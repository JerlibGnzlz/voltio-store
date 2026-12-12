import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { config } from './config.js';
import { db } from './lib/db.js';
import { Router } from './lib/router.js';
import { HttpError, UserError } from './lib/errors.js';
import { log } from './lib/log.js';
import { allow } from './lib/ratelimit.js';
import { parseMultipart } from './lib/multipart.js';
import {
  loadSession, createSession, saveSession, destroySession, cookieHeader, clearCookieHeader, purgeExpiredSessions,
} from './lib/session.js';
import { expirePendingOrders } from './lib/orders.js';
import { seed } from './lib/seed.js';
import { layout, errorPage } from './views/layout.js';
import { isRaw } from './lib/html.js';

import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import cartRoutes from './routes/cart.js';
import checkoutRoutes from './routes/checkout.js';
import ordersRoutes from './routes/orders.js';
import profileRoutes from './routes/profile.js';
import adminRoutes from './routes/admin.js';

const router = new Router();
[authRoutes, catalogRoutes, cartRoutes, checkoutRoutes, ordersRoutes, profileRoutes, adminRoutes].forEach((r) => r(router));
router.get('/healthz', { public: true }, (ctx) => ctx.text(200, 'ok'));

// CSP estricta: la app no usa JavaScript ni estilos en línea.
// Con Stripe, el POST /checkout redirige a checkout.stripe.com y CSP aplica form-action también a esa redirección.
const CSP = `default-src 'none'; img-src 'self'; style-src 'self'; form-action 'self'${config.stripe ? ' https://checkout.stripe.com' : ''}; base-uri 'none'; frame-ancestors 'none'; object-src 'none'`;
function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
}

const MIME = { '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };

function serveFile(ctx, root, rel) {
  const { res, req } = ctx;
  const full = path.resolve(root, rel);
  const ext = path.extname(full).toLowerCase();
  // Anti path-traversal: debe quedar dentro de root y tener una extensión permitida.
  if (!full.startsWith(root + path.sep) || !MIME[ext] || rel.includes('\0')) return ctx.notFound();
  fs.readFile(full, (err, data) => {
    if (err) return ctx.notFound();
    res.writeHead(200, {
      'Content-Type': MIME[ext],
      'Content-Length': data.length,
      'Cache-Control': 'public, max-age=3600',
      'Content-Security-Policy': "default-src 'none'; style-src 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

async function readBody(req, limit) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > limit) throw new HttpError(413, 'Contenido demasiado grande');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Contenido demasiado grande');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/**
 * IP del cliente. Con proxy propio, X-Forwarded-For se lee DESDE LA DERECHA: cada proxy añade al final la IP
 * de quien le habló, así que las entradas de la izquierda las puede inventar el cliente y NO se usan.
 * Si hay menos entradas que proxies configurados, se usa la IP del socket (falla hacia "compartida", no hacia "falsificable").
 */
function clientIp(req) {
  const sock = req.socket.remoteAddress || 'unknown';
  if (!config.trustProxy) return sock;
  const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const candidate = parts[parts.length - config.trustProxyHops];
  return candidate && net.isIP(candidate) ? candidate : sock;
}

function makeCtx(req, res, url) {
  const ctx = {
    req, res, url, params: {}, body: Object.create(null), files: Object.create(null), user: null, session: null, rawBody: '',
    ip: clientIp(req),
    query: url.searchParams,
  };
  ctx.send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  ctx.text = (status, s) => ctx.send(status, s, { 'Content-Type': 'text/plain; charset=utf-8' });
  ctx.page = (status, title, content) => {
    const out = layout(ctx, title, content);
    ctx.send(status, out.toString(), { 'Content-Type': 'text/html; charset=utf-8' });
  };
  // Solo rutas internas: evita open redirect (rechaza "//host", "\\host" y URLs absolutas).
  ctx.redirect = (to) => ctx.send(303, '', { Location: /^\/(?![/\\])[^\r\n]*$/.test(to) ? to : '/' });
  ctx.notFound = () => ctx.page(404, 'No encontrado', errorPage('404', 'La página no existe.'));
  ctx.forbidden = () => ctx.page(403, 'Acceso denegado', errorPage('403', 'No tienes permiso para ver esta página.'));
  /** Garantiza una sesión (anónima o autenticada) para poder emitir el token CSRF y mensajes flash. */
  ctx.ensureSession = () => {
    if (!ctx.session) {
      ctx.session = createSession({});
      res.setHeader('Set-Cookie', cookieHeader(ctx.session.id));
    }
    return ctx.session;
  };
  ctx.csrfToken = () => ctx.ensureSession().data.csrf;
  ctx.flash = (type, msg) => {
    const s = ctx.ensureSession();
    s.data.flash = { type, msg };
    s.dirty = true;
  };
  ctx.takeFlash = () => {
    const f = ctx.session?.data.flash;
    if (f) { delete ctx.session.data.flash; ctx.session.dirty = true; }
    return f;
  };
  /** Anti session-fixation: nueva sesión (nuevo id y nuevo token CSRF) al iniciar o cerrar sesión. */
  ctx.login = (userId) => {
    destroySession(ctx.session);
    ctx.session = createSession({ uid: userId });
    res.setHeader('Set-Cookie', cookieHeader(ctx.session.id));
  };
  ctx.logout = () => {
    destroySession(ctx.session);
    ctx.session = null;
    ctx.user = null;
    res.setHeader('Set-Cookie', clearCookieHeader());
  };
  return ctx;
}

function csrfOk(ctx) {
  const a = Buffer.from(String(ctx.body._csrf || ''));
  const b = Buffer.from(ctx.session?.data.csrf || '');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handle(req, res) {
  securityHeaders(res);
  let ctx;
  try {
    const url = new URL(req.url, 'http://localhost');
    ctx = makeCtx(req, res, url);

    if (!allow(`g:${ctx.ip}`, 600, 60_000)) return ctx.text(429, 'Demasiadas solicitudes');
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return ctx.send(405, 'Método no permitido', { Allow: 'GET, HEAD, POST' });

    const p = url.pathname;
    if (req.method !== 'POST') {
      if (p.startsWith('/static/')) return serveFile(ctx, config.publicDir, p.slice(8));
      if (p.startsWith('/uploads/') && /^[a-f0-9]{32}\.(png|jpg|webp)$/.test(p.slice(9))) {
        return serveFile(ctx, path.join(config.dataDir, 'uploads'), p.slice(9));
      }
    }

    const m = router.match(req.method, p);
    if (m.badRequest) return ctx.text(400, 'Solicitud inválida');
    if (!m.route) return m.pathMatched ? ctx.send(405, 'Método no permitido') : ctx.notFound();
    const { route, params } = m;
    ctx.params = params;

    ctx.session = loadSession(req);
    if (ctx.session?.data.uid) {
      ctx.user = db.prepare('SELECT id,email,role,name,street,city,state,zip,country,phone FROM users WHERE id = ?').get(ctx.session.data.uid) || null;
      if (!ctx.user) { destroySession(ctx.session); ctx.session = null; }
    }

    if (req.method === 'POST') {
      const type = String(req.headers['content-type'] || '');
      if (route.opts.raw) {
        ctx.rawBody = (await readBody(req, route.opts.rawLimit || 8 * 1024)).toString('utf8');
      } else {
        // Defensa en profundidad contra CSRF: Origin / Sec-Fetch-Site además del token.
        const origin = req.headers.origin;
        if (origin && origin !== 'null') {
          let host = null;
          try { host = new URL(origin).host; } catch { /* inválido */ }
          if (host !== req.headers.host) return ctx.text(403, 'Origen no permitido');
        } else if (origin === 'null' || req.headers['sec-fetch-site'] === 'cross-site') {
          return ctx.text(403, 'Origen no permitido');
        }
        if (route.opts.multipart) {
          if (!type.startsWith('multipart/form-data')) throw new HttpError(415, 'Tipo no soportado');
          const parsed = parseMultipart(await readBody(req, config.maxUpload + 64 * 1024), type);
          ctx.body = parsed.fields;
          ctx.files = parsed.files;
        } else {
          if (!type.startsWith('application/x-www-form-urlencoded')) throw new HttpError(415, 'Tipo no soportado');
          const buf = await readBody(req, config.maxBody);
          for (const [k, v] of new URLSearchParams(buf.toString('utf8'))) ctx.body[k] = v;
        }
        if (!csrfOk(ctx)) {
          log('csrf.rejected', { ip: ctx.ip, path: p });
          return ctx.page(403, 'Solicitud rechazada', errorPage('403', 'Tu sesión expiró o el formulario no es válido. Vuelve atrás y recarga la página.'));
        }
      }
    }

    // Control de acceso en el servidor (A01): denegar por defecto.
    if (!route.opts.public) {
      if (!ctx.user) {
        if (req.method === 'GET') ctx.flash('info', 'Inicia sesión para continuar.');
        return ctx.redirect('/login');
      }
      if (route.opts.admin && ctx.user.role !== 'admin') {
        log('access.denied', { userId: ctx.user.id, path: p });
        return ctx.forbidden();
      }
    }

    await route.handler(ctx);
    if (ctx.session?.dirty) saveSession(ctx.session);
  } catch (err) {
    if (res.headersSent) return res.destroy();
    if (err instanceof HttpError) {
      return (ctx ?? makeCtx(req, res, new URL('http://x/'))).text(err.status, err.message);
    }
    if (err instanceof UserError && ctx) {
      ctx.flash('error', err.message);
      return ctx.redirect(req.headers.referer ? new URL(req.headers.referer, 'http://x').pathname : '/');
    }
    // Nunca exponer trazas ni detalles internos al cliente (A05/A09).
    log('error', { message: err.message, stack: config.isProd ? undefined : err.stack, path: req.url });
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Error interno del servidor');
  }
}

await seed();
expirePendingOrders();
setInterval(() => { purgeExpiredSessions(); expirePendingOrders(); }, 5 * 60 * 1000).unref();

const server = http.createServer(handle);
server.headersTimeout = 10_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 50;
server.listen(config.port, config.host, () => {
  console.log(`Voltio Store escuchando en http://${config.host}:${config.port} (${config.isProd ? 'producción' : 'desarrollo'})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
