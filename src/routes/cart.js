import { db } from '../lib/db.js';
import { html, money } from '../lib/html.js';
import { parseId, intRange } from '../lib/validate.js';
import { getCart, setQty, checkCoupon } from '../lib/cart.js';
import { allow } from '../lib/ratelimit.js';
import { csrfField } from '../views/layout.js';

export default function (r) {
  r.get('/cart', (ctx) => {
    const c = getCart(ctx.user.id);
    ctx.page(200, 'Carrito', html`<h1>Tu carrito</h1>
${c.items.length === 0 ? html`<p>Tu carrito está vacío. <a href="/">Ver catálogo</a></p>` : html`
<table><thead><tr><th>Producto</th><th>Precio</th><th>Cantidad</th><th>Subtotal</th><th></th></tr></thead><tbody>
${c.items.map((i) => html`<tr><td><a href="/products/${i.id}">${i.name}</a>${i.qty > i.stock ? html`<br><span class="muted">Stock disponible: ${i.stock}</span>` : ''}</td>
<td>${money(i.price)}</td>
<td><form method="post" action="/cart/update" class="inline">${csrfField(ctx)}<input type="hidden" name="product_id" value="${i.id}">
<input class="qty" type="number" name="qty" min="1" max="99" step="1" required value="${i.qty}" aria-label="Cantidad de ${i.name}"><button type="submit" class="secondary">Actualizar</button></form></td>
<td>${money(i.price * i.qty)}</td>
<td><form method="post" action="/cart/remove" class="inline">${csrfField(ctx)}<input type="hidden" name="product_id" value="${i.id}"><button type="submit" class="danger">Quitar</button></form></td></tr>`)}
</tbody></table>
<h2>Cupón</h2>
${c.coupon ? html`<p>Cupón <strong>${c.coupon.code}</strong> aplicado (−${c.coupon.percent}%).
<form method="post" action="/cart/coupon/remove" class="inline">${csrfField(ctx)}<button type="submit" class="secondary">Quitar cupón</button></form></p>`
    : html`${c.couponError ? html`<p class="flash error">${c.couponError}</p>` : ''}<form method="post" action="/cart/coupon">${csrfField(ctx)}
<label for="code">Código de descuento</label><input id="code" name="code" minlength="3" maxlength="32" pattern="[A-Za-z0-9_\\-]{3,32}" title="3 a 32 caracteres: letras, números, guion y guion bajo" autocomplete="off" required>
<p><button type="submit">Aplicar</button></p></form>`}
<p>Subtotal: ${money(c.subtotal)}</p>${c.discount ? html`<p>Descuento: −${money(c.discount)}</p>` : ''}
<p class="price">Total: ${money(c.total)}</p><p class="muted">El total lo calcula el servidor al pagar.</p>
<a class="btn" href="/checkout">Ir al pago</a>`}`);
  });

  r.post('/cart/add', (ctx) => {
    const pid = parseId(ctx.body.product_id);
    const qty = intRange(ctx.body.qty ?? '1', 1, 99);
    if (!pid || !qty) { ctx.flash('error', 'Datos inválidos.'); return ctx.redirect('/'); }
    const cur = db.prepare('SELECT qty FROM cart_items WHERE user_id = ? AND product_id = ?').get(ctx.user.id, pid)?.qty ?? 0;
    const res = setQty(ctx.user.id, pid, cur + qty);
    if (res.error) { ctx.flash('error', res.error); return ctx.redirect('/'); }
    ctx.flash('ok', res.clamped ? 'Agregado (limitado por el stock disponible).' : 'Producto agregado al carrito.');
    ctx.redirect('/cart');
  });

  r.post('/cart/update', (ctx) => {
    const pid = parseId(ctx.body.product_id);
    const qty = intRange(ctx.body.qty, 0, 99);
    if (!pid || qty === null) { ctx.flash('error', 'Cantidad inválida.'); return ctx.redirect('/cart'); }
    const res = setQty(ctx.user.id, pid, qty);
    if (res.error) ctx.flash('error', res.error);
    else if (res.clamped) ctx.flash('error', `Cantidad ajustada al stock disponible (${res.qty}).`);
    else ctx.flash('ok', 'Carrito actualizado.');
    ctx.redirect('/cart');
  });

  r.post('/cart/remove', (ctx) => {
    const pid = parseId(ctx.body.product_id);
    if (pid) db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(ctx.user.id, pid);
    ctx.flash('ok', 'Producto eliminado.');
    ctx.redirect('/cart');
  });

  r.post('/cart/coupon', (ctx) => {
    // Evita enumerar códigos de cupón por fuerza bruta.
    if (!allow(`coupon:${ctx.user.id}`, 10, 10 * 60 * 1000)) return ctx.text(429, 'Demasiados intentos con cupones.');
    const v = checkCoupon(ctx.body.code);
    if (!v.ok) { ctx.flash('error', v.reason); return ctx.redirect('/cart'); }
    db.prepare('INSERT INTO carts (user_id, coupon_code) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET coupon_code = excluded.coupon_code')
      .run(ctx.user.id, v.coupon.code);
    ctx.flash('ok', `Cupón ${v.coupon.code} aplicado: ${v.coupon.percent}% de descuento.`);
    ctx.redirect('/cart');
  });

  r.post('/cart/coupon/remove', (ctx) => {
    db.prepare('UPDATE carts SET coupon_code = NULL WHERE user_id = ?').run(ctx.user.id);
    ctx.redirect('/cart');
  });
}
