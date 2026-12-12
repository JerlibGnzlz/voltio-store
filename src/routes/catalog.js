import { db } from '../lib/db.js';
import { html, money, fmtDate } from '../lib/html.js';
import { parseId, intRange, text } from '../lib/validate.js';
import { csrfField } from '../views/layout.js';
import { allow } from '../lib/ratelimit.js';

const SORTS = { new: 'created_at DESC, id DESC', price_asc: 'price_cents ASC, id', price_desc: 'price_cents DESC, id', name: 'name COLLATE NOCASE' };
const PAGE = 12;

export default function (r) {
  r.get('/', { public: true }, (ctx) => {
    const q = text(ctx.query.get('q') ?? '', { max: 100 }) ?? '';
    const cat = text(ctx.query.get('category') ?? '', { max: 40 }) ?? '';
    const sort = SORTS[ctx.query.get('sort')] ? ctx.query.get('sort') : 'new';
    const page = intRange(ctx.query.get('page') ?? '1', 1, 10000) ?? 1;
    const where = [];
    const args = [];
    if (q) {
      // Consulta parametrizada; se escapan los comodines de LIKE.
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      where.push("(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      args.push(like, like);
    }
    if (cat) { where.push('category = ?'); args.push(cat); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) n FROM products ${w}`).get(...args).n;
    const rows = db.prepare(`SELECT id,name,price_cents,stock,image,category FROM products ${w} ORDER BY ${SORTS[sort]} LIMIT ? OFFSET ?`)
      .all(...args, PAGE, (page - 1) * PAGE);
    const cats = db.prepare("SELECT DISTINCT category FROM products WHERE category <> '' ORDER BY category").all();
    const pages = Math.max(1, Math.ceil(total / PAGE));
    const link = (p) => `/?${new URLSearchParams({ q, category: cat, sort, page: String(p) })}`;
    ctx.page(200, 'Catálogo', html`<h1>Catálogo</h1>
<form class="filters" method="get" action="/">
<input type="search" name="q" value="${q}" placeholder="Buscar productos…" maxlength="100" aria-label="Buscar">
<select name="category" aria-label="Categoría"><option value="">Todas las categorías</option>
${cats.map((c) => html`<option value="${c.category}" ${c.category === cat ? 'selected' : ''}>${c.category}</option>`)}</select>
<select name="sort" aria-label="Orden">
<option value="new" ${sort === 'new' ? 'selected' : ''}>Más recientes</option>
<option value="price_asc" ${sort === 'price_asc' ? 'selected' : ''}>Precio: menor a mayor</option>
<option value="price_desc" ${sort === 'price_desc' ? 'selected' : ''}>Precio: mayor a menor</option>
<option value="name" ${sort === 'name' ? 'selected' : ''}>Nombre</option></select>
<button type="submit">Filtrar</button></form>
<p class="muted">${total} producto(s)</p>
<div class="grid">${rows.map((p) => html`<article class="card">
<a href="/products/${p.id}"><img src="${p.image}" alt="${p.name}" width="480" height="360" loading="lazy"></a>
<h2><a href="/products/${p.id}">${p.name}</a></h2><p class="price">${money(p.price_cents)}</p>
<p class="muted">${p.stock > 0 ? `Stock: ${p.stock}` : 'Agotado'}</p></article>`)}</div>
${rows.length === 0 ? html`<p>No se encontraron productos.</p>` : ''}
<p class="pager">${page > 1 ? html`<a href="${link(page - 1)}">« Anterior</a>` : ''}Página ${page} de ${pages}
${page < pages ? html` <a href="${link(page + 1)}">Siguiente »</a>` : ''}</p>`);
  });

  r.get('/products/:id', { public: true }, (ctx) => {
    const id = parseId(ctx.params.id);
    const p = id && db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) return ctx.notFound();
    const reviews = db.prepare(`SELECT r.id, r.rating, r.body, r.created_at, u.name FROM reviews r JOIN users u ON u.id = r.user_id
      WHERE r.product_id = ? ORDER BY r.created_at DESC LIMIT 100`).all(id);
    const avg = reviews.length ? (reviews.reduce((s, x) => s + x.rating, 0) / reviews.length).toFixed(1) : null;
    const mine = ctx.user && db.prepare('SELECT 1 FROM reviews WHERE product_id = ? AND user_id = ?').get(id, ctx.user.id);
    ctx.page(200, p.name, html`<div class="detail">
<img src="${p.image}" alt="${p.name}" width="480" height="360">
<div><h1>${p.name}</h1><p class="price">${money(p.price_cents)}</p>
<p>${p.stock > 0 ? `Stock disponible: ${p.stock} unidades` : 'Agotado'}</p>
<p class="muted">Categoría: ${p.category || 'General'}</p><p>${p.description}</p>
${p.stock > 0 ? html`<form method="post" action="/cart/add">${csrfField(ctx)}<input type="hidden" name="product_id" value="${p.id}">
<label for="qty">Cantidad</label><input class="qty" id="qty" name="qty" type="number" min="1" max="${Math.min(p.stock, 99)}" value="1">
<p><button type="submit">Agregar al carrito</button></p></form>` : ''}</div></div>
<section><h2>Reseñas ${avg ? html`<span class="muted">(${avg} / 5 · ${reviews.length})</span>` : ''}</h2>
${reviews.length === 0 ? html`<p class="muted">Aún no hay reseñas.</p>` : ''}
${reviews.map((v) => html`<div class="review"><strong>${'★'.repeat(v.rating)}${'☆'.repeat(5 - v.rating)}</strong>
<span class="muted"> ${v.name || 'Cliente'} · ${fmtDate(v.created_at)}</span><p>${v.body}</p>
${ctx.user?.role === 'admin' ? html`<form method="post" action="/admin/reviews/${v.id}/delete" class="inline">${csrfField(ctx)}<button type="submit" class="danger">Borrar reseña</button></form>` : ''}</div>`)}
${ctx.user
    ? (mine ? html`<p class="muted">Ya publicaste una reseña para este producto.</p>`
      : html`<h3>Escribe tu reseña</h3><form method="post" action="/products/${p.id}/reviews">${csrfField(ctx)}
<label for="rating">Puntuación</label><select id="rating" name="rating" required>${[5, 4, 3, 2, 1].map((n) => html`<option value="${n}">${n}</option>`)}</select>
<label for="body">Comentario</label><textarea id="body" name="body" rows="4" minlength="3" maxlength="1000" required></textarea><p class="hint">Entre 3 y 1000 caracteres.</p>
<p><button type="submit">Publicar reseña</button></p></form>`)
    : html`<p><a href="/login">Inicia sesión</a> para publicar una reseña.</p>`}</section>`);
  });

  r.post('/products/:id/reviews', (ctx) => {
    const id = parseId(ctx.params.id);
    if (!id || !db.prepare('SELECT 1 FROM products WHERE id = ?').get(id)) return ctx.notFound();
    if (!allow(`review:${ctx.user.id}`, 5, 10 * 60 * 1000)) return ctx.text(429, 'Demasiadas reseñas. Intenta más tarde.');
    const rating = intRange(ctx.body.rating, 1, 5);
    const body = text(ctx.body.body, { min: 3, max: 1000, multiline: true });
    if (!rating || !body) {
      const len = typeof ctx.body.body === 'string' ? ctx.body.body.trim().length : 0;
      ctx.flash('error', !rating ? 'Elige una puntuación de 1 a 5.'
        : len < 3 ? 'Escribe un comentario de al menos 3 caracteres.'
          : len > 1000 ? 'El comentario no puede superar 1000 caracteres.' : 'El comentario contiene caracteres no permitidos.');
      return ctx.redirect(`/products/${id}`);
    }
    try {
      db.prepare('INSERT INTO reviews (product_id,user_id,rating,body,created_at) VALUES (?,?,?,?,?)').run(id, ctx.user.id, rating, body, Date.now());
      ctx.flash('ok', 'Reseña publicada.');
    } catch (e) {
      if (!/UNIQUE/.test(e.message)) throw e;
      ctx.flash('error', 'Ya publicaste una reseña para este producto.');
    }
    ctx.redirect(`/products/${id}`);
  });
}
