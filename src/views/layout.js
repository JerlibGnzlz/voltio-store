import { html, esc, raw } from '../lib/html.js';
import { cartCount } from '../lib/cart.js';

export function csrfField(ctx) {
  return html`<input type="hidden" name="_csrf" value="${ctx.csrfToken()}">`;
}

/** Mensaje de error bajo un campo (accesible con role="alert"). */
export function fieldError(errors, key) {
  return errors?.[key] ? html`<p class="field-error" id="err-${key}" role="alert">${errors[key]}</p>` : '';
}

export function errorPage(code, msg) {
  return html`<section class="narrow"><h1>${code}</h1><p>${msg}</p><p><a href="/">Volver al catálogo</a></p></section>`;
}

export function layout(ctx, title, content) {
  const u = ctx.user;
  const flash = ctx.takeFlash();
  const nav = u
    ? html`<a href="/cart">Carrito (${cartCount(u.id)})</a>
        <a href="/orders">Mis pedidos</a>
        <a href="/profile">Perfil</a>
        ${u.role === 'admin' ? html`<a href="/admin">Administración</a>` : ''}
        <form method="post" action="/logout" class="inline">${csrfField(ctx)}<button class="link" type="submit">Salir (${u.email})</button></form>`
    : html`<a href="/login">Iniciar sesión</a><a href="/register">Registrarse</a>`;
  return raw(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Voltio Store</title><link rel="stylesheet" href="/static/css/app.css"></head>
<body><header><a class="brand" href="/">⚡ Voltio Store</a><nav>${nav}</nav></header>
<main>${flash ? html`<p class="flash ${flash.type === 'error' ? 'error' : 'ok'}" role="status">${flash.msg}</p>` : ''}${content}</main>
<footer>Pasarela en modo sandbox: no se realizan cobros reales.</footer></body></html>`);
}
