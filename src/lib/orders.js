import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { getCart } from './cart.js';
import { UserError } from './errors.js';
import { config } from '../config.js';
import { log } from './log.js';

export const STATUS_LABEL = {
  pending: 'Pendiente de pago',
  paid: 'Pagada',
  failed: 'Pago rechazado',
  cancelled: 'Cancelada / expirada',
};

export function addressComplete(u) {
  return ['name', 'street', 'city', 'state', 'zip', 'country', 'phone'].every((k) => u[k]);
}

/** Crea la orden "pending" con una instantánea de precios y dirección, y reserva el stock. */
export function createOrderFromCart(userId) {
  return tx(() => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!addressComplete(user)) throw new UserError('Completa tu dirección de envío en el perfil antes de pagar.');
    const pending = db.prepare("SELECT COUNT(*) n FROM orders WHERE user_id = ? AND status = 'pending'").get(userId).n;
    if (pending >= config.maxPendingOrdersPerUser) {
      throw new UserError('Tienes pagos pendientes. Complétalos o cancélalos desde "Mis pedidos" antes de crear otro.');
    }
    const cart = getCart(userId);
    if (!cart.items.length) throw new UserError('Tu carrito está vacío.');
    for (const i of cart.items) {
      if (i.qty > i.stock) throw new UserError(`Stock insuficiente para "${i.name}" (disponible: ${i.stock}).`);
    }
    const now = Date.now();
    const orderId = Number(db.prepare(`INSERT INTO orders
      (user_id,status,subtotal_cents,discount_cents,total_cents,coupon_code,
       ship_name,ship_street,ship_city,ship_state,ship_zip,ship_country,ship_phone,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      userId, 'pending', cart.subtotal, cart.discount, cart.total, cart.coupon?.code ?? null,
      user.name, user.street, user.city, user.state, user.zip, user.country, user.phone, now).lastInsertRowid);
    for (const i of cart.items) {
      db.prepare('INSERT INTO order_items (order_id,product_id,name,unit_price_cents,qty) VALUES (?,?,?,?,?)')
        .run(orderId, i.id, i.name, i.price, i.qty);
      const r = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?').run(i.qty, i.id, i.qty);
      if (r.changes !== 1) throw new UserError(`Stock insuficiente para "${i.name}".`);
    }
    if (cart.coupon) {
      const r = db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE code = ? AND (max_uses IS NULL OR used_count < max_uses)')
        .run(cart.coupon.code);
      if (r.changes !== 1) throw new UserError('El cupón ya no está disponible.');
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM carts WHERE user_id = ?').run(userId);
    const ref = crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO payments (order_id,ref,amount_cents,status,created_at) VALUES (?,?,?,?,?)')
      .run(orderId, ref, cart.total, 'pending', now);
    return { orderId, ref };
  });
}

/** Orden pendiente -> failed/cancelled: devuelve stock y cupón. Idempotente. */
export function releaseOrder(orderId, status) {
  return tx(() => {
    const o = db.prepare('SELECT status, coupon_code FROM orders WHERE id = ?').get(orderId);
    if (!o || o.status !== 'pending') return false;
    for (const i of db.prepare('SELECT product_id, qty FROM order_items WHERE order_id = ?').all(orderId)) {
      if (i.product_id) db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(i.qty, i.product_id);
    }
    if (o.coupon_code) db.prepare('UPDATE coupons SET used_count = MAX(used_count - 1, 0) WHERE code = ?').run(o.coupon_code);
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
    db.prepare("UPDATE payments SET status = 'failed' WHERE order_id = ? AND status = 'pending'").run(orderId);
    return true;
  });
}

export function expirePendingOrders() {
  const old = db.prepare("SELECT id FROM orders WHERE status = 'pending' AND created_at < ?").all(Date.now() - config.pendingOrderTtlMs);
  for (const o of old) {
    if (releaseOrder(o.id, 'cancelled')) log('order.expired', { orderId: o.id });
  }
}
