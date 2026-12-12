import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const int = (v, d) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : d);
const isProd = env.NODE_ENV === 'production';

if (env.PAYMENT_WEBHOOK_SECRET && env.PAYMENT_WEBHOOK_SECRET.length < 32) {
  throw new Error('PAYMENT_WEBHOOK_SECRET debe tener al menos 32 caracteres');
}

const port = int(env.PORT, 3000);

// Stripe (opcional). Si no hay claves se usa la pasarela sandbox integrada.
const stripeKey = env.STRIPE_SECRET_KEY || '';
const stripeWhsec = env.STRIPE_WEBHOOK_SECRET || '';
const appUrl = (env.APP_URL || '').replace(/\/+$/, '');
if (stripeKey) {
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/.test(stripeKey)) throw new Error('STRIPE_SECRET_KEY con formato inválido');
  if (!/^whsec_[A-Za-z0-9]{10,}$/.test(stripeWhsec)) throw new Error('STRIPE_WEBHOOK_SECRET (whsec_...) es obligatorio con Stripe');
  if (!/^https?:\/\/[^/\s]+$/.test(appUrl)) throw new Error('APP_URL (p. ej. https://tu-dominio.com) es obligatorio con Stripe');
  if (isProd && !appUrl.startsWith('https://')) throw new Error('APP_URL debe ser https en producción');
}

export const config = Object.freeze({
  root,
  isProd,
  port,
  host: env.HOST || '127.0.0.1',
  dataDir: path.resolve(env.DATA_DIR || path.join(root, 'data')),
  publicDir: path.join(root, 'public'),
  // Solo confiar en X-Forwarded-For si hay un proxy propio delante.
  trustProxy: env.TRUST_PROXY === '1',
  // Cuántos proxies propios hay delante (cada uno añade la IP de quien le habló al final de X-Forwarded-For).
  trustProxyHops: int(env.TRUST_PROXY_HOPS, 1),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === '1' : isProd,
  // Si no se define, se genera uno aleatorio por proceso (suficiente para la pasarela sandbox).
  webhookSecret: env.PAYMENT_WEBHOOK_SECRET || crypto.randomBytes(32).toString('hex'),
  internalUrl: env.INTERNAL_URL || `http://127.0.0.1:${port}`,
  stripe: stripeKey ? Object.freeze({
    secretKey: stripeKey,
    webhookSecret: stripeWhsec,
    appUrl,
    apiBase: env.STRIPE_API_BASE || 'https://api.stripe.com', // solo para pruebas locales
  }) : null,
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  seedDemo: env.SEED_DEMO !== '0',
  sessionIdleMs: 2 * 60 * 60 * 1000,
  sessionMaxMs: 12 * 60 * 60 * 1000,
  maxBody: 100 * 1024,
  maxUpload: 2 * 1024 * 1024,
  // Reserva de stock sin pagar: corta en sandbox. Stripe Checkout exige sesiones de al menos 30 min.
  pendingOrderTtlMs: stripeKey ? 31 * 60 * 1000 : 5 * 60 * 1000,
  maxPendingOrdersPerUser: 2,
  // scrypt, parámetros recomendados por OWASP (N=2^15, r=8, p=3)
  scrypt: { N: 2 ** 15, r: 8, p: 3 },
});
