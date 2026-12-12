import { db } from '../lib/db.js';
import { html } from '../lib/html.js';
import { hashPassword, verifyPassword, passwordProblem, DUMMY_HASH } from '../lib/password.js';
import { isEmail, text } from '../lib/validate.js';
import { allow, peek, record } from '../lib/ratelimit.js';
import { log } from '../lib/log.js';
import { csrfField, fieldError } from '../views/layout.js';

const loginForm = (ctx, email = '') => html`<section class="narrow"><h1>Iniciar sesión</h1>
<form method="post" action="/login" autocomplete="on">${csrfField(ctx)}
<label for="email">Email</label><input id="email" name="email" type="email" maxlength="254" required value="${email}" autocomplete="username">
<label for="password">Contraseña</label><input id="password" name="password" type="password" maxlength="128" required autocomplete="current-password">
<p><button type="submit">Entrar</button></p></form><p>¿Sin cuenta? <a href="/register">Regístrate</a></p></section>`;

const registerForm = (ctx, email = '', errors = {}) => html`<section class="narrow"><h1>Crear cuenta</h1>
<form method="post" action="/register">${csrfField(ctx)}
<label for="email">Email</label><input id="email" name="email" type="email" maxlength="254" required value="${email}" autocomplete="username" ${errors.email ? html`aria-invalid="true" aria-describedby="err-email"` : ''}>
${fieldError(errors, 'email')}
<label for="password">Contraseña</label><input id="password" name="password" type="password" minlength="10" maxlength="128" required autocomplete="new-password" ${errors.password ? html`aria-invalid="true" aria-describedby="err-password"` : ''}>
${errors.password ? fieldError(errors, 'password') : html`<p class="hint">Entre 10 y 128 caracteres. Una frase larga es mejor que una clave corta con símbolos.</p>`}
<label for="password2">Repite la contraseña</label><input id="password2" name="password2" type="password" minlength="10" maxlength="128" required autocomplete="new-password" ${errors.password2 ? html`aria-invalid="true" aria-describedby="err-password2"` : ''}>
${fieldError(errors, 'password2')}
<p><button type="submit">Registrarme</button></p></form><p>¿Ya tienes cuenta? <a href="/login">Inicia sesión</a></p></section>`;

export default function (r) {
  r.get('/login', { public: true }, (ctx) => (ctx.user ? ctx.redirect('/') : ctx.page(200, 'Iniciar sesión', loginForm(ctx))));
  r.get('/register', { public: true }, (ctx) => (ctx.user ? ctx.redirect('/') : ctx.page(200, 'Registro', registerForm(ctx))));

  r.post('/register', { public: true }, async (ctx) => {
    if (!allow(`reg:${ctx.ip}`, 10, 60 * 60 * 1000) || !allow('reg:all', 200, 60 * 60 * 1000)) return ctx.text(429, 'Demasiados registros. Intenta más tarde.');
    const email = text(ctx.body.email, { min: 3, max: 254 })?.toLowerCase();
    const { password, password2 } = ctx.body;
    const fail = (errors) => { ctx.flash('error', 'Revisa los campos marcados.'); return ctx.page(400, 'Registro', registerForm(ctx, email || '', errors)); };
    if (!email || !isEmail(email)) return fail({ email: 'Ingresa un email válido, por ejemplo nombre@dominio.com.' });
    const problem = passwordProblem(password, email);
    if (problem) return fail({ password: problem });
    if (password !== password2) return fail({ password2: 'Las contraseñas no coinciden.' });
    const hash = await hashPassword(password);
    // Misma respuesta (estado, mensaje y redirección) exista o no el correo: no hay oráculo de enumeración.
    // Tampoco se inicia sesión automáticamente; el usuario entra por /login.
    try {
      // El rol nunca viene del cliente: siempre 'customer' (anti mass-assignment).
      const id = Number(db.prepare("INSERT INTO users (email,password_hash,role,created_at) VALUES (?,?, 'customer', ?)")
        .run(email, hash, Date.now()).lastInsertRowid);
      log('auth.register', { userId: id });
    } catch (e) {
      if (!/UNIQUE/.test(e.message)) throw e;
      log('auth.register_duplicate', { ip: ctx.ip });
    }
    ctx.flash('ok', 'Solicitud recibida. Si el correo es nuevo, tu cuenta ya está creada: inicia sesión.');
    return ctx.redirect('/login');
  });

  r.post('/login', { public: true }, async (ctx) => {
    const email = text(ctx.body.email, { min: 3, max: 254 })?.toLowerCase() || '';
    const password = typeof ctx.body.password === 'string' ? ctx.body.password.slice(0, 128) : '';
    // Anti fuerza bruta / credential stuffing: por IP+email y por IP.
    // Tres límites: por IP+cuenta, por IP y por cuenta (este último no depende de la IP, así que
    // una IP falsificada o compartida no permite adivinar contraseñas sin freno). Solo cuentan los fallos.
    if (!allow(`login:${ctx.ip}:${email}`, 5, 15 * 60 * 1000) || !allow(`loginip:${ctx.ip}`, 100, 15 * 60 * 1000)
      || (email && peek(`acct:${email}`) >= 20)) {
      log('auth.rate_limited', { ip: ctx.ip });
      return ctx.text(429, 'Demasiados intentos. Espera unos minutos.');
    }
    const user = email ? db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email) : null;
    // Siempre se ejecuta scrypt (con hash ficticio si no existe) para no filtrar usuarios por tiempo.
    const ok = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) {
      if (email) record(`acct:${email}`, 15 * 60 * 1000);
      // xff (recortado) permite ajustar TRUST_PROXY_HOPS mirando los registros.
      log('auth.login_failed', { ip: ctx.ip, xff: String(ctx.req.headers['x-forwarded-for'] || '').slice(0, 200) });
      ctx.flash('error', 'Email o contraseña incorrectos.'); // mensaje genérico
      return ctx.page(401, 'Iniciar sesión', loginForm(ctx, email));
    }
    log('auth.login', { userId: user.id });
    ctx.login(user.id);
    ctx.redirect('/');
  });

  r.post('/logout', (ctx) => {
    log('auth.logout', { userId: ctx.user.id });
    ctx.logout();
    ctx.redirect('/login');
  });
}
