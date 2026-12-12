import { db } from '../lib/db.js';
import { html, money, fmtDate } from '../lib/html.js';
import { parseId } from '../lib/validate.js';
import { STATUS_LABEL } from '../lib/orders.js';

export function orderDetail(o, items, { admin = false } = {}) {
  return html`<h1>Pedido #${o.id}</h1>
<p><span class="badge ${o.status}">${STATUS_LABEL[o.status]}</span> · ${fmtDate(o.created_at)}${o.paid_at ? ` · pagado ${fmtDate(o.paid_at)}` : ''}</p>
${admin ? html`<p>Cliente: ${o.email}</p>` : ''}
${o.status === 'pending' ? html`<p class="muted">Esperando la confirmación del pago por parte del servidor…</p>` : ''}
<h2>Envío a</h2><p>${o.ship_name}<br>${o.ship_street}<br>${o.ship_city}, ${o.ship_state} ${o.ship_zip}<br>${o.ship_country}<br>Tel: ${o.ship_phone}</p>
<table><thead><tr><th>Producto</th><th>Precio</th><th>Cant.</th><th>Subtotal</th></tr></thead><tbody>
${items.map((i) => html`<tr><td>${i.name}</td><td>${money(i.unit_price_cents)}</td><td>${i.qty}</td><td>${money(i.unit_price_cents * i.qty)}</td></tr>`)}</tbody></table>
<p>Subtotal: ${money(o.subtotal_cents)}</p>${o.discount_cents ? html`<p>Descuento (${o.coupon_code}): −${money(o.discount_cents)}</p>` : ''}
<p class="price">Total: ${money(o.total_cents)}</p>`;
}

export default function (r) {
  r.get('/orders', (ctx) => {
    // A01: filtrado SIEMPRE por el usuario de la sesión.
    const rows = db.prepare('SELECT id,status,total_cents,created_at FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 200').all(ctx.user.id);
    ctx.page(200, 'Mis pedidos', html`<h1>Mis pedidos</h1>${rows.length === 0 ? html`<p>Aún no tienes pedidos.</p>` : html`
<table><thead><tr><th>#</th><th>Fecha</th><th>Estado</th><th>Total</th></tr></thead><tbody>
${rows.map((o) => html`<tr><td><a href="/orders/${o.id}">#${o.id}</a></td><td>${fmtDate(o.created_at)}</td>
<td><span class="badge ${o.status}">${STATUS_LABEL[o.status]}</span></td><td>${money(o.total_cents)}</td></tr>`)}</tbody></table>`}`);
  });

  r.get('/orders/:id', (ctx) => {
    const id = parseId(ctx.params.id);
    // Anti-IDOR: un pedido ajeno responde 404, igual que uno inexistente.
    const o = id && db.prepare('SELECT o.*, u.email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ? AND o.user_id = ?').get(id, ctx.user.id);
    if (!o) return ctx.notFound();
    const items = db.prepare('SELECT name,unit_price_cents,qty FROM order_items WHERE order_id = ?').all(id);
    ctx.page(200, `Pedido #${id}`, html`${orderDetail(o, items)}<p><a href="/orders">Volver a mis pedidos</a></p>`);
  });
}
