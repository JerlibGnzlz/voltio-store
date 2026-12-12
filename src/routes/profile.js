import { db } from '../lib/db.js';
import { html } from '../lib/html.js';
import { text } from '../lib/validate.js';
import { csrfField } from '../views/layout.js';

const FIELDS = [
  ['name', 'Nombre completo', 100], ['street', 'Calle y número', 150], ['city', 'Ciudad', 80],
  ['state', 'Provincia / Estado', 80], ['zip', 'Código postal', 12], ['country', 'País', 60], ['phone', 'Teléfono', 25],
];

export default function (r) {
  r.get('/profile', (ctx) => {
    ctx.page(200, 'Mi perfil', html`<section class="narrow"><h1>Mi perfil</h1><p class="muted">${ctx.user.email}</p>
<h2>Dirección de envío</h2><form method="post" action="/profile">${csrfField(ctx)}
${FIELDS.map(([k, label, max]) => html`<label for="${k}">${label}</label><input id="${k}" name="${k}" maxlength="${max}" required value="${ctx.user[k]}">`)}
<p><button type="submit">Guardar</button></p></form></section>`);
  });

  r.post('/profile', (ctx) => {
    const vals = {};
    for (const [k, label, max] of FIELDS) {
      const v = text(ctx.body[k], { min: 1, max });
      if (v === null) { ctx.flash('error', `Campo inválido: ${label}.`); return ctx.redirect('/profile'); }
      vals[k] = v;
    }
    if (!/^[0-9+()\-\s]{6,25}$/.test(vals.phone)) { ctx.flash('error', 'Teléfono inválido.'); return ctx.redirect('/profile'); }
    // Lista blanca de campos: no se acepta role, email, etc. desde el formulario.
    db.prepare('UPDATE users SET name=?, street=?, city=?, state=?, zip=?, country=?, phone=? WHERE id=?')
      .run(vals.name, vals.street, vals.city, vals.state, vals.zip, vals.country, vals.phone, ctx.user.id);
    ctx.flash('ok', 'Dirección guardada.');
    ctx.redirect('/profile');
  });
}
