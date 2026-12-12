import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { config } from '../config.js';
import { releaseOrder } from './orders.js';
import { log } from './log.js';

// ---- Firma de webhooks (HMAC-SHA256 sobre "timestamp.cuerpo", como Stripe/MercadoPago) ----
export function signPayload(rawBody, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac('sha256', config.webhookSecret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

/** Verifica firmas con formato "t=...,v1=..." (el mismo esquema que usa Stripe; admite varias v1). */
export function verifySignature(rawBody, header, secret = config.webhookSecret) {
  const parts = String(header || '').split(',').map((p) => p.trim());
  const t = parts.find((p) => p.startsWith('t='))?.slice(2);
  const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!t || !/^\d{1,12}$/.test(t) || sigs.length === 0 || sigs.length > 5) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false; // anti-replay: 5 min
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  return sigs.some((s) => /^[a-f0-9]{64}$/.test(s) && crypto.timingSafeEqual(expected, Buffer.from(s, 'hex')));
}

/**
 * Confirmación del lado del servidor: la ÚNICA vía para pasar una orden a "paid".
 * Verifica que el pago exista, siga pendiente y que el importe coincida con la orden.
 */
export function applyPaymentEvent({ ref, status, amount }) {
  if (typeof ref !== 'string' || !/^[a-f0-9]{32}$/.test(ref)) return { code: 400, msg: 'ref inválida' };
  if (!['succeeded', 'failed', 'cancelled'].includes(status)) return { code: 400, msg: 'status inválido' };
  const pay = db.prepare('SELECT * FROM payments WHERE ref = ?').get(ref);
  if (!pay) return { code: 404, msg: 'pago desconocido' };
  if (pay.status !== 'pending') return { code: 200, msg: 'ya procesado' }; // idempotente
  if (status === 'succeeded') {
    if (amount !== pay.amount_cents) {
      log('payment.amount_mismatch', { orderId: pay.order_id });
      return { code: 400, msg: 'importe no coincide' };
    }
    const ok = tx(() => {
      const r = db.prepare("UPDATE orders SET status='paid', paid_at=? WHERE id=? AND status='pending'").run(Date.now(), pay.order_id);
      if (r.changes !== 1) return false;
      db.prepare("UPDATE payments SET status='succeeded' WHERE id=?").run(pay.id);
      return true;
    });
    if (!ok) return { code: 409, msg: 'la orden no está pendiente' };
    log('order.paid', { orderId: pay.order_id });
  } else {
    releaseOrder(pay.order_id, status === 'cancelled' ? 'cancelled' : 'failed');
    log('order.payment_failed', { orderId: pay.order_id, status });
  }
  return { code: 200, msg: 'ok' };
}

/** La pasarela sandbox notifica al servidor por una llamada servidor-a-servidor firmada. */
export async function notifyWebhook(payload) {
  const body = JSON.stringify(payload);
  const res = await fetch(`${config.internalUrl}/webhooks/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': signPayload(body) },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return res.status;
}

/** Tarjetas de prueba de la pasarela sandbox. */
export function sandboxCardResult(numberRaw) {
  const n = String(numberRaw || '').replace(/[\s-]/g, '');
  if (n === '4242424242424242') return 'succeeded';
  return 'failed'; // 4000000000000002 y cualquier otra
}
