import { db } from '../lib/db.js';
import { html } from '../lib/html.js';
import { text } from '../lib/validate.js';
import { csrfField, fieldError } from '../views/layout.js';

const LETTERS = /^[\p{L}\p{M}][\p{L}\p{M}'’ .\-]*$/u;
// Patrones HTML (validación del navegador). Los datos se vuelven a validar siempre en el servidor.
const ZIP_PATTERN = '[A-Za-z0-9][A-Za-z0-9 \\-]{2,11}';
const PHONE_PATTERN = '[0-9+\\(\\)\\- ]{6,25}';

const FIELDS = [
  { k: 'name', label: 'Nombre completo', min: 2, max: 100, re: LETTERS, msg: 'Usa solo letras, espacios, puntos, guiones y apóstrofes.', ac: 'name' },
  { k: 'street', label: 'Calle y número', min: 5, max: 150, re: /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’ .,#°/\-]*$/u, msg: 'Contiene caracteres no permitidos.', ac: 'street-address' },
  { k: 'city', label: 'Ciudad', min: 2, max: 80, re: LETTERS, msg: 'Usa solo letras, espacios, puntos, guiones y apóstrofes.', ac: 'address-level2' },
  { k: 'state', label: 'Provincia / Estado', min: 2, max: 80, re: LETTERS, msg: 'Usa solo letras, espacios, puntos, guiones y apóstrofes.', ac: 'address-level1' },
  { k: 'zip', label: 'Código postal', min: 3, max: 12, re: /^[A-Za-z0-9][A-Za-z0-9 \-]*$/, msg: 'Usa solo letras, números, espacios y guiones.', ac: 'postal-code', pattern: ZIP_PATTERN, hint: 'Entre 3 y 12 caracteres.' },
  { k: 'country', label: 'País', min: 2, max: 60, re: LETTERS, msg: 'Usa solo letras, espacios, puntos, guiones y apóstrofes.', ac: 'country-name' },
  { k: 'phone', label: 'Teléfono', min: 6, max: 25, re: /^[0-9+()\- ]+$/, msg: 'Usa solo números, espacios y los símbolos + ( ) -.', ac: 'tel', type: 'tel', pattern: PHONE_PATTERN, hint: 'Ejemplo: +593 99 123 4567', digits: 6 },
];

/** Valida un campo y devuelve un mensaje de error o null. */
function problem(f, raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return 'Este campo es obligatorio.';
  if (text(raw, { max: 1000 }) === null) return 'Contiene caracteres no permitidos.';
  const v = raw.normalize('NFC').trim();
  if (v.length < f.min) return `Debe tener al menos ${f.min} caracteres.`;
  if (v.length > f.max) return `No puede superar ${f.max} caracteres.`;
  if (!f.re.test(v)) return f.msg;
  if (f.digits && v.replace(/\D/g, '').length < f.digits) return `Debe incluir al menos ${f.digits} dígitos.`;
  return null;
}

function form(ctx, values, errors = {}) {
  return html`<section class="narrow"><h1>Mi perfil</h1><p class="muted">${ctx.user.email}</p>
<h2>Dirección de envío</h2><form method="post" action="/profile">${csrfField(ctx)}
${FIELDS.map((f) => html`<label for="${f.k}">${f.label}</label>
<input id="${f.k}" name="${f.k}" type="${f.type || 'text'}" required minlength="${f.min}" maxlength="${f.max}" autocomplete="${f.ac}"
${f.pattern ? html`pattern="${f.pattern}" title="${f.hint}"` : ''} value="${values[f.k] ?? ''}"
${errors[f.k] ? html`aria-invalid="true" aria-describedby="err-${f.k}"` : ''}>
${f.hint && !errors[f.k] ? html`<p class="hint">${f.hint}</p>` : ''}${fieldError(errors, f.k)}`)}
<p><button type="submit">Guardar</button></p></form></section>`;
}

export default function (r) {
  r.get('/profile', (ctx) => ctx.page(200, 'Mi perfil', form(ctx, ctx.user)));

  r.post('/profile', (ctx) => {
    const values = {};
    const errors = {};
    // Lista blanca de campos: no se acepta role, email, etc. desde el formulario.
    for (const f of FIELDS) {
      const raw = ctx.body[f.k];
      values[f.k] = typeof raw === 'string' ? raw.trim().slice(0, f.max + 20) : '';
      const err = problem(f, raw);
      if (err) errors[f.k] = err; else values[f.k] = raw.normalize('NFC').trim();
    }
    if (Object.keys(errors).length) {
      ctx.flash('error', 'Revisa los campos marcados.');
      return ctx.page(400, 'Mi perfil', form(ctx, values, errors));
    }
    db.prepare('UPDATE users SET name=?, street=?, city=?, state=?, zip=?, country=?, phone=? WHERE id=?')
      .run(values.name, values.street, values.city, values.state, values.zip, values.country, values.phone, ctx.user.id);
    ctx.flash('ok', 'Dirección guardada.');
    ctx.redirect('/profile');
  });
}
