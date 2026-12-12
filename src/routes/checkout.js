import { db } from '../lib/db.js';
import { html, money } from '../lib/html.js';
import { getCart } from '../lib/cart.js';
import { createOrderFromCart, addressComplete } from '../lib/orders.js';
import { applyPaymentEvent, verifySignature, notifyWebhook, sandboxCardResult } from '../lib/payments.js';
import { allow } from '../lib/ratelimit.js';
import { log } from '../lib/log.js';
import { csrfField, fieldError } from '../views/layout.js';
import { config } from '../config.js';
import { createCheckoutSession, handleStripeEvent } from '../lib/stripe.js';
import { releaseOrder } from '../lib/orders.js';
import { UserError } from '../lib/errors.js';

export default function (r) {
  r.get('/checkout', (ctx) => {
    const c = getCart(ctx.user.id);
    if (!c.items.length) { ctx.flash('error', 'Tu carrito está vacío.'); return ctx.redirect('/cart'); }
    const u = ctx.user;
    const okAddr = addressComplete(u);
    ctx.page(200, 'Checkout', html`<h1>Resumen y pago</h1>
<h2>Dirección de envío</h2>
${okAddr ? html`<p>${u.name}<br>${u.street}<br>${u.city}, ${u.state} ${u.zip}<br>${u.country}<br>Tel: ${u.phone}</p><p><a href="/profile">Editar dirección</a></p>`
    : html`<p class="flash error">Necesitas completar tu dirección de envío. <a href="/profile">Ir al perfil</a></p>`}
<h2>Productos</h2><ul>${c.items.map((i) => html`<li>${i.qty} × ${i.name} — ${money(i.price * i.qty)}</li>`)}</ul>
<p>Subtotal: ${money(c.subtotal)}</p>${c.discount ? html`<p>Descuento (${c.coupon.code}): −${money(c.discount)}</p>` : ''}
<p class="price">Total a pagar: ${money(c.total)}</p>
${okAddr ? html`<form method="post" action="/checkout">${csrfField(ctx)}<button type="submit">${config.stripe ? 'Pagar con tarjeta (Stripe)' : 'Pagar con la pasarela sandbox'}</button></form>` : ''}`);
  });

  r.post('/checkout', async (ctx) => {
    if (!allow(`checkout:${ctx.user.id}`, 10, 10 * 60 * 1000)) return ctx.text(429, 'Demasiados intentos.');
    // El importe sale del carrito en la BD, nunca del formulario.
    const { orderId, ref } = createOrderFromCart(ctx.user.id);
    log('order.created', { orderId, userId: ctx.user.id });
    if (config.stripe) {
      try {
        const amount = db.prepare('SELECT amount_cents FROM payments WHERE ref = ?').get(ref).amount_cents;
        const url = await createCheckoutSession({ orderId, ref, amountCents: amount });
        return ctx.send(303, '', { Location: url });
      } catch (e) {
        releaseOrder(orderId, 'failed'); // devuelve stock y cupón
        throw e instanceof UserError ? e : new UserError('No se pudo iniciar el pago.');
      }
    }
    ctx.redirect(`/sandbox/pay/${ref}`);
  });

  // ---- Pasarela de pagos SANDBOX (simula un proveedor externo; no almacena datos de tarjeta) ----
  const getPayment = (ref) => (/^[a-f0-9]{32}$/.test(ref)
    ? db.prepare('SELECT * FROM payments WHERE ref = ?').get(ref) : null);

  const luhn = (n) => { let sum = 0; [...n].reverse().forEach((c, i) => { let d = Number(c); if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }); return sum % 10 === 0; };
  /** Valida los datos de la tarjeta de prueba (formato, Luhn, vencimiento). No se guardan ni se registran. */
  function cardErrors(b) {
    const errors = {};
    const card = String(b.card ?? '').replace(/[\s-]/g, '');
    if (!/^\d{13,19}$/.test(card)) errors.card = 'Ingresa un número de tarjeta de 13 a 19 dígitos.';
    else if (!luhn(card)) errors.card = 'El número de tarjeta no es válido.';
    const m = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(String(b.exp ?? '').trim());
    if (!m) errors.exp = 'Usa el formato MM/AA, por ejemplo 12/30.';
    else {
      const now = new Date();
      if (2000 + Number(m[2]) < now.getUTCFullYear() || (2000 + Number(m[2]) === now.getUTCFullYear() && Number(m[1]) < now.getUTCMonth() + 1)) errors.exp = 'La tarjeta está vencida.';
    }
    if (!/^\d{3,4}$/.test(String(b.cvc ?? '').trim())) errors.cvc = 'El CVC debe tener 3 o 4 dígitos.';
    return errors;
  }

  const gatewayPage = (ctx, p, errors = {}, v = {}) => {
    const bad = (k) => (errors[k] ? html`aria-invalid="true" aria-describedby="err-${k}"` : '');
    return html`<section class="narrow sandbox"><h1>Pasarela de pago (SANDBOX)</h1>
<p>Importe: <strong>${money(p.amount_cents)}</strong></p>
${p.status !== 'pending' ? html`<p>Este pago ya fue procesado.</p><p><a href="/orders/${p.order_id}">Ver pedido</a></p>` : html`
<p class="muted">Tarjeta aprobada: 4242 4242 4242 4242. Rechazada: 4000 0000 0000 0002. Cualquier fecha futura y CVC.</p>
<form method="post" action="/sandbox/pay/${p.ref}" autocomplete="off">${csrfField(ctx)}
<label for="card">Número de tarjeta de prueba</label><input id="card" name="card" inputmode="numeric" required pattern="[0-9 \\-]{13,23}" title="13 a 19 dígitos" maxlength="23" value="${v.card ?? ''}" ${bad('card')}>${fieldError(errors, 'card')}
<label for="exp">Vencimiento (MM/AA)</label><input id="exp" name="exp" required pattern="(0[1-9]|1[0-2])/[0-9]{2}" title="Formato MM/AA" maxlength="5" placeholder="12/30" value="${v.exp ?? ''}" ${bad('exp')}>${fieldError(errors, 'exp')}
<label for="cvc">CVC</label><input id="cvc" name="cvc" inputmode="numeric" required pattern="[0-9]{3,4}" title="3 o 4 dígitos" maxlength="4" value="" ${bad('cvc')}>${fieldError(errors, 'cvc')}
<p><button type="submit" name="action" value="pay">Pagar</button>
<button type="submit" name="action" value="cancel" class="secondary" formnovalidate>Cancelar</button></p></form>`}</section>`;
  };

  r.get('/sandbox/pay/:ref', { public: true }, (ctx) => {
    if (config.stripe) return ctx.notFound();
    const p = getPayment(ctx.params.ref);
    if (!p) return ctx.notFound();
    ctx.page(200, 'Pasarela sandbox', gatewayPage(ctx, p));
  });

  r.post('/sandbox/pay/:ref', { public: true }, async (ctx) => {
    if (config.stripe) return ctx.notFound();
    const p = getPayment(ctx.params.ref);
    if (!p) return ctx.notFound();
    if (!allow(`gw:${ctx.ip}`, 20, 10 * 60 * 1000)) return ctx.text(429, 'Demasiados intentos.');
    if (p.status === 'pending') {
      if (ctx.body.action !== 'cancel') {
        const errors = cardErrors(ctx.body);
        if (Object.keys(errors).length) {
          return ctx.page(400, 'Pasarela sandbox', gatewayPage(ctx, p, errors, { card: String(ctx.body.card ?? '').slice(0, 23), exp: String(ctx.body.exp ?? '').slice(0, 5) }));
        }
      }
      const status = ctx.body.action === 'cancel' ? 'cancelled' : sandboxCardResult(ctx.body.card);
      // La pasarela confirma al servidor con una llamada firmada (HMAC). El navegador no puede marcar "pagada".
      const code = await notifyWebhook({ ref: p.ref, status, amount: p.amount_cents });
      if (code !== 200) log('webhook.unexpected_status', { code });
    }
    ctx.redirect(`/orders/${p.order_id}`);
  });

  // Webhook servidor-a-servidor: única vía para pasar una orden a "paid".
  r.post('/webhooks/payments', { public: true, raw: true }, (ctx) => {
    if (config.stripe) return ctx.notFound(); // con Stripe solo se aceptan eventos de Stripe
    if (!verifySignature(ctx.rawBody, ctx.req.headers['x-signature'])) {
      log('webhook.bad_signature', { ip: ctx.ip });
      return ctx.text(401, 'firma inválida');
    }
    let evt;
    try { evt = JSON.parse(ctx.rawBody); } catch { return ctx.text(400, 'json inválido'); }
    const out = applyPaymentEvent({ ref: evt?.ref, status: evt?.status, amount: evt?.amount });
    ctx.text(out.code, out.msg);
  });

  // Webhook de Stripe: firma verificada con el secreto "whsec_" antes de confiar en el contenido.
  r.post('/webhooks/stripe', { public: true, raw: true, rawLimit: 64 * 1024 }, (ctx) => {
    if (!config.stripe) return ctx.notFound();
    if (!verifySignature(ctx.rawBody, ctx.req.headers['stripe-signature'], config.stripe.webhookSecret)) {
      log('webhook.bad_signature', { ip: ctx.ip, provider: 'stripe' });
      return ctx.text(400, 'firma inválida');
    }
    let evt;
    try { evt = JSON.parse(ctx.rawBody); } catch { return ctx.text(400, 'json inválido'); }
    const out = handleStripeEvent(evt);
    ctx.text(out.code, out.msg);
  });
}
