import { db } from './db.js';

/** Valida un cupón. Siempre se evalúa en el servidor. */
export function checkCoupon(codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return { ok: false, reason: 'Cupón inválido.' };
  const c = db.prepare('SELECT * FROM coupons WHERE code = ?').get(code);
  if (!c || !c.active) return { ok: false, reason: 'Cupón inválido.' };
  if (c.expires_at && c.expires_at < Date.now()) return { ok: false, reason: 'El cupón ha expirado.' };
  if (c.max_uses !== null && c.used_count >= c.max_uses) return { ok: false, reason: 'El cupón ya alcanzó su límite de usos.' };
  return { ok: true, coupon: c };
}

/** El total se calcula aquí con precios de la BD; el cliente nunca envía importes. */
export function getCart(userId) {
  const items = db.prepare(`
    SELECT ci.product_id AS id, ci.qty, p.name, p.price_cents AS price, p.stock, p.image
    FROM cart_items ci JOIN products p ON p.id = ci.product_id
    WHERE ci.user_id = ? ORDER BY ci.added_at`).all(userId);
  const row = db.prepare('SELECT coupon_code FROM carts WHERE user_id = ?').get(userId);
  let coupon = null;
  let couponError = null;
  if (row?.coupon_code) {
    const v = checkCoupon(row.coupon_code);
    if (v.ok) coupon = v.coupon; else couponError = v.reason;
  }
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const discount = coupon ? Math.floor((subtotal * coupon.percent) / 100) : 0;
  return { items, subtotal, discount, total: subtotal - discount, coupon, couponError };
}

export function cartCount(userId) {
  return db.prepare('SELECT COALESCE(SUM(qty),0) AS n FROM cart_items WHERE user_id = ?').get(userId).n;
}

export function setQty(userId, productId, qty) {
  const p = db.prepare('SELECT stock FROM products WHERE id = ?').get(productId);
  if (!p) return { error: 'Producto no encontrado.' };
  if (qty <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(userId, productId);
    return { removed: true };
  }
  if (p.stock <= 0) return { error: 'Producto agotado.' };
  const final = Math.min(qty, p.stock, 99);
  db.prepare(`INSERT INTO cart_items (user_id, product_id, qty, added_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, product_id) DO UPDATE SET qty = excluded.qty`).run(userId, productId, final, Date.now());
  return { qty: final, clamped: final < qty };
}
