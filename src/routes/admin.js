import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../lib/db.js';
import { config } from '../config.js';
import { html, money, fmtDate } from '../lib/html.js';
import { parseId, parsePrice, intRange, text } from '../lib/validate.js';
import { sniffImage } from '../lib/multipart.js';
import { STATUS_LABEL } from '../lib/orders.js';
import { log } from '../lib/log.js';
import { csrfField } from '../views/layout.js';
import { orderDetail } from './orders.js';

const A = { admin: true };
const AM = { admin: true, multipart: true };
const uploadsDir = () => path.join(config.dataDir, 'uploads');

function productForm(ctx, p = {}, action, title) {
  return html`<section class="narrow"><h1>${title}</h1>
<form method="post" action="${action}" enctype="multipart/form-data">${csrfField(ctx)}
<label for="name">Nombre</label><input id="name" name="name" maxlength="120" required value="${p.name ?? ''}">
<label for="description">Descripción</label><textarea id="description" name="description" rows="4" maxlength="2000">${p.description ?? ''}</textarea>
<label for="price">Precio (USD)</label><input id="price" name="price" inputmode="decimal" required value="${p.price_cents !== undefined ? (p.price_cents / 100).toFixed(2) : ''}">
<label for="stock">Stock</label><input id="stock" name="stock" type="number" min="0" max="100000" required value="${p.stock ?? 0}">
<label for="category">Categoría</label><input id="category" name="category" maxlength="40" value="${p.category ?? ''}">
<label for="image">Imagen (PNG, JPG o WEBP, máx. 2 MB)</label>
${p.image ? html`<img src="${p.image}" alt="Imagen actual" width="120">` : ''}
<input id="image" name="image" type="file" accept="image/png,image/jpeg,image/webp">
<p><button type="submit">Guardar</button> <a href="/admin/products">Cancelar</a></p></form></section>`;
}

/** Valida los campos y guarda la imagen (verificando la firma real del archivo). */
function readProduct(ctx) {
  const name = text(ctx.body.name, { min: 1, max: 120 });
  const description = text(ctx.body.description, { max: 2000, multiline: true });
  const price = parsePrice(ctx.body.price);
  const stock = intRange(ctx.body.stock, 0, 100000);
  const category = text(ctx.body.category, { max: 40 });
  if (name === null || description === null || price === null || stock === null || category === null) {
    return { error: 'Revisa los campos: nombre, precio (ej. 19.99), stock y textos válidos.' };
  }
  let image = null;
  const f = ctx.files.image;
  if (f) {
    if (f.data.length > config.maxUpload) return { error: 'La imagen supera 2 MB.' };
    const ext = sniffImage(f.data);
    if (!ext) return { error: 'Formato de imagen no permitido (solo PNG, JPG o WEBP).' };
    // Nombre aleatorio generado por el servidor: se ignora el nombre original del archivo.
    const file = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir(), file), f.data, { mode: 0o600 });
    image = `/uploads/${file}`;
  }
  return { name, description, price, stock, category, image };
}

function removeUpload(image) {
  const m = /^\/uploads\/([a-f0-9]{32}\.(?:png|jpg|webp))$/.exec(image || '');
  if (m) fs.rmSync(path.join(uploadsDir(), m[1]), { force: true });
}

export default function (r) {
  r.get('/admin', A, (ctx) => ctx.page(200, 'Administración', html`<h1>Panel de administración</h1>
<p><a class="btn" href="/admin/products">Productos</a> <a class="btn" href="/admin/orders">Todos los pedidos</a></p>`));

  r.get('/admin/products', A, (ctx) => {
    const rows = db.prepare('SELECT id,name,price_cents,stock,image FROM products ORDER BY id DESC').all();
    ctx.page(200, 'Productos', html`<h1>Productos</h1><p><a class="btn" href="/admin/products/new">Nuevo producto</a></p>
<table><thead><tr><th>Imagen</th><th>Nombre</th><th>Precio</th><th>Stock</th><th></th></tr></thead><tbody>
${rows.map((p) => html`<tr><td><img src="${p.image}" alt="" width="60"></td><td>${p.name}</td><td>${money(p.price_cents)}</td><td>${p.stock}</td>
<td><a class="btn secondary" href="/admin/products/${p.id}/edit">Editar</a>
<form method="post" action="/admin/products/${p.id}/delete" class="inline">${csrfField(ctx)}<button type="submit" class="danger">Borrar</button></form></td></tr>`)}</tbody></table>`);
  });

  r.get('/admin/products/new', A, (ctx) => ctx.page(200, 'Nuevo producto', productForm(ctx, {}, '/admin/products', 'Nuevo producto')));

  r.post('/admin/products', AM, (ctx) => {
    const v = readProduct(ctx);
    if (v.error) { ctx.flash('error', v.error); return ctx.redirect('/admin/products/new'); }
    const id = Number(db.prepare('INSERT INTO products (name,description,price_cents,stock,category,image,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(v.name, v.description, v.price, v.stock, v.category, v.image ?? '/static/img/placeholder.svg', Date.now()).lastInsertRowid);
    log('admin.product_created', { adminId: ctx.user.id, productId: id });
    ctx.flash('ok', 'Producto creado.');
    ctx.redirect('/admin/products');
  });

  r.get('/admin/products/:id/edit', A, (ctx) => {
    const id = parseId(ctx.params.id);
    const p = id && db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) return ctx.notFound();
    ctx.page(200, 'Editar producto', productForm(ctx, p, `/admin/products/${id}`, 'Editar producto'));
  });

  r.post('/admin/products/:id', AM, (ctx) => {
    const id = parseId(ctx.params.id);
    const p = id && db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) return ctx.notFound();
    const v = readProduct(ctx);
    if (v.error) { ctx.flash('error', v.error); return ctx.redirect(`/admin/products/${id}/edit`); }
    db.prepare('UPDATE products SET name=?, description=?, price_cents=?, stock=?, category=?, image=? WHERE id=?')
      .run(v.name, v.description, v.price, v.stock, v.category, v.image ?? p.image, id);
    if (v.image) removeUpload(p.image);
    if (v.price !== p.price_cents) log('admin.price_changed', { adminId: ctx.user.id, productId: id, from: p.price_cents, to: v.price });
    ctx.flash('ok', 'Producto actualizado.');
    ctx.redirect('/admin/products');
  });

  r.post('/admin/products/:id/delete', A, (ctx) => {
    const id = parseId(ctx.params.id);
    const p = id && db.prepare('SELECT image FROM products WHERE id = ?').get(id);
    if (!p) return ctx.notFound();
    db.prepare('DELETE FROM products WHERE id = ?').run(id); // los pedidos conservan su instantánea (product_id -> NULL)
    removeUpload(p.image);
    log('admin.product_deleted', { adminId: ctx.user.id, productId: id });
    ctx.flash('ok', 'Producto eliminado.');
    ctx.redirect('/admin/products');
  });

  r.get('/admin/orders', A, (ctx) => {
    const rows = db.prepare('SELECT o.id,o.status,o.total_cents,o.created_at,u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 500').all();
    ctx.page(200, 'Pedidos', html`<h1>Todos los pedidos</h1><table><thead><tr><th>#</th><th>Cliente</th><th>Fecha</th><th>Estado</th><th>Total</th></tr></thead><tbody>
${rows.map((o) => html`<tr><td><a href="/admin/orders/${o.id}">#${o.id}</a></td><td>${o.email}</td><td>${fmtDate(o.created_at)}</td>
<td><span class="badge ${o.status}">${STATUS_LABEL[o.status]}</span></td><td>${money(o.total_cents)}</td></tr>`)}</tbody></table>`);
  });

  r.get('/admin/orders/:id', A, (ctx) => {
    const id = parseId(ctx.params.id);
    const o = id && db.prepare('SELECT o.*, u.email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id = ?').get(id);
    if (!o) return ctx.notFound();
    const items = db.prepare('SELECT name,unit_price_cents,qty FROM order_items WHERE order_id = ?').all(id);
    ctx.page(200, `Pedido #${id}`, html`${orderDetail(o, items, { admin: true })}<p><a href="/admin/orders">Volver</a></p>`);
  });
}
