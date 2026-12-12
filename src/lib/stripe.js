import { config } from '../config.js';
import { UserError } from './errors.js';
import { log } from './log.js';
import { applyPaymentEvent } from './payments.js';

/** Crea una sesión de Stripe Checkout (página de pago alojada: los datos de tarjeta nunca llegan a este servidor). */
export async function createCheckoutSession({ orderId, ref, amountCents }) {
  const { secretKey, appUrl, apiBase } = config.stripe;
  const form = new URLSearchParams({
    mode: 'payment',
    client_reference_id: ref,
    'metadata[order_id]': String(orderId),
    success_url: `${appUrl}/orders/${orderId}`,
    cancel_url: `${appUrl}/orders/${orderId}`,
    expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60), // Stripe exige >= 30 min
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(amountCents), // total ya calculado en el servidor
    'line_items[0][price_data][product_data][name]': `Voltio Store, pedido #${orderId}`,
  });
  let res;
  try {
    res = await fetch(`${apiBase}/v1/checkout/sessions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secretKey}`,
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': `order-${orderId}-${ref}`,
      },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    log('stripe.unreachable', { orderId, message: e.message });
    throw new UserError('No se pudo contactar con la pasarela de pago. Intenta de nuevo.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.url !== 'string') {
    log('stripe.session_failed', { orderId, status: res.status, type: data?.error?.type }); // sin cuerpo completo ni claves
    throw new UserError('La pasarela de pago rechazó la solicitud. Intenta de nuevo.');
  }
  // Solo se redirige a hosts de Stripe (evita open redirect si la respuesta fuera manipulada).
  const u = new URL(data.url);
  if (u.protocol !== 'https:' && apiBase === 'https://api.stripe.com') throw new UserError('Respuesta de pago inválida.');
  if (apiBase === 'https://api.stripe.com' && u.hostname !== 'checkout.stripe.com') throw new UserError('Respuesta de pago inválida.');
  return data.url;
}

/** Traduce eventos de Stripe a la confirmación del servidor. La verificación de firma se hace antes de llamar aquí. */
export function handleStripeEvent(evt) {
  const s = evt?.data?.object;
  if (!s || typeof evt.type !== 'string') return { code: 400, msg: 'evento inválido' };
  const ref = s.client_reference_id;
  switch (evt.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      // En pagos asíncronos "completed" llega con payment_status != paid: se espera al evento posterior.
      if (s.payment_status !== 'paid') return { code: 200, msg: 'pendiente' };
      if (s.currency !== 'usd') return { code: 400, msg: 'moneda inválida' };
      return applyPaymentEvent({ ref, status: 'succeeded', amount: s.amount_total });
    case 'checkout.session.async_payment_failed':
      return applyPaymentEvent({ ref, status: 'failed' });
    case 'checkout.session.expired':
      return applyPaymentEvent({ ref, status: 'cancelled' });
    default:
      return { code: 200, msg: 'ignorado' };
  }
}
