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
import { csrfField, fieldError } from '../views/layout.js';
import { orderDetail } from './orders.js';

const A = { admin: true };
const AM = { admin: true, multipart: true };
const uploadsDir = () => path.join(config.dataDir, 'uploads');

const PRICE_PATTERN = '[0-9]{1,7}([.,][0-9]{1,2})?';

function productForm(ctx, p = {}, action, title, errors = {}) {
  const bad = (k) => (errors[k] ? html`aria-invalid="true" aria-describedby="err-${k}"` : '');
  return html`<section class="narrow"><h1>${title}</h1>
<form method="post" action="${action}" enctype="multipart/form-data">${csrfField(ctx)}
<label for="name">Nombre</label><input id="name" name="name" minlength="2" maxlength="120" required value="${p.name ?? ''}" ${bad('name')}>${fieldError(errors, 'name')}
<label for="description">Descripción</label><textarea id="description" name="description" rows="4" maxlength="2000" ${bad('description')}>${p.description ?? ''}</textarea>${fieldError(errors, 'description')}
<label for="price">Precio (USD)</label><input id="price" name="price" inputmode="decimal" required pattern="${PRICE_PATTERN}" title="Número mayor que 0 con hasta 2 decimales, por ejemplo 19.99" value="${p.price ?? ''}" ${bad('price')}>
${errors.price ? fieldError(errors, 'price') : html`<p class="hint">Mayor que 0, hasta 2 decimales. Ejemplo: 19.99</p>`}
<label for="stock">Stock</label><input id="stock" name="stock" type="number" min="0" max="100000" step="1" required value="${p.stock ?? 0}" ${bad('stock')}>${fieldError(errors, 'stock')}
<label for="category">Categoría</label><input id="category" name="category" maxlength="40" value="${p.category ?? ''}" ${bad('category')}>${fieldError(errors, 'category')}
<label for="image">Imagen (PNG, JPG o WEBP, máx. 2 MB)</label>
${p.image ? html`<img src="${p.image}" alt="Imagen actual" width="120">` : ''}
<input id="image" name="image" type="file" accept="image/png,image/jpeg,image/webp" ${bad('image')}>${fieldError(errors, 'image')}
<p><button type="submit">Guardar</button> <a href="/admin/products">Cancelar</a></p></form></section>`;
}

/** Valida los campos y devuelve { errors, data }. La imagen se guarda en disco solo si todo es válido. */
function readProduct(ctx) {
  const errors = {};
  const s = (v) => (typeof v === 'string' ? v : '');
  const name = text(ctx.body.name, { min: 2, max: 120 });
  if (name === null) errors.name = s(ctx.body.name).trim().length < 2 ? 'El nombre debe tener entre 2 y 120 caracteres.' : 'El nombre no es válido (máx. 120 caracteres, sin caracteres de control).';
  const description = text(ctx.body.description, { max: 2000, multiline: true });
  if (description === null) errors.description = 'La descripción no es válida (máx. 2000 caracteres).';
  const price = parsePrice(ctx.body.price);
  if (price === null) errors.price = 'Ingresa un precio válido con hasta 2 decimales, por ejemplo 19.99.';
  else if (price <= 0) errors.price = 'El precio debe ser mayor que 0.';
  const stock = intRange(ctx.body.stock, 0, 100000);
  if (stock === null) errors.stock = 'El stock debe ser un número entero entre 0 y 100000.';
  const category = text(ctx.body.category, { max: 40 });
  if (category === null) errors.category = 'La categoría no es válida (máx. 40 caracteres).';
  let ext = null;
  const f = ctx.files.image;
  if (f) {
    if (f.data.length > config.maxUpload) errors.image = 'La imagen supera los 2 MB.';
    else if (!(ext = sniffImage(f.data))) errors.image = 'Formato no permitido. Sube un archivo PNG, JPG o WEBP válido.';
  }
  if (Object.keys(errors).length) return { errors };
  let image = null;
  if (ext) {
    // Nombre aleatorio generado por el servidor: se ignora el nombre original del archivo.
    const file = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir(), file), f.data, { mode: 0o600 });
    image = `/uploads/${file}`;
  }
  return { errors, data: { name, description, price, stock, category, image } };
}

/** Valores escritos por el usuario, para volver a mostrar el formulario sin perderlos. */
function typed(ctx, image) {
  const s = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  return { name: s(ctx.body.name, 200), description: s(ctx.body.description, 2100), price: s(ctx.body.price, 20),
    stock: s(ctx.body.stock, 12), category: s(ctx.body.category, 80), image };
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
    const { errors, data: v } = readProduct(ctx);
    if (v === undefined) {
      ctx.flash('error', 'Revisa los campos marcados.');
      return ctx.page(400, 'Nuevo producto', productForm(ctx, typed(ctx, ''), '/admin/products', 'Nuevo producto', errors));
    }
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
    ctx.page(200, 'Editar producto', productForm(ctx, { ...p, price: (p.price_cents / 100).toFixed(2) }, `/admin/products/${id}`, 'Editar producto'));
  });

  r.post('/admin/products/:id', AM, (ctx) => {
    const id = parseId(ctx.params.id);
    const p = id && db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) return ctx.notFound();
    const { errors, data: v } = readProduct(ctx);
    if (v === undefined) {
      ctx.flash('error', 'Revisa los campos marcados.');
      return ctx.page(400, 'Editar producto', productForm(ctx, typed(ctx, p.image), `/admin/products/${id}`, 'Editar producto', errors));
    }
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

  r.post('/admin/reviews/:id/delete', A, (ctx) => {
    const id = parseId(ctx.params.id);
    const rv = id && db.prepare('SELECT product_id FROM reviews WHERE id = ?').get(id);
    if (!rv) return ctx.notFound();
    db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
    log('admin.review_deleted', { adminId: ctx.user.id, reviewId: id });
    ctx.flash('ok', 'Reseña eliminada.');
    ctx.redirect(`/products/${rv.product_id}`);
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
