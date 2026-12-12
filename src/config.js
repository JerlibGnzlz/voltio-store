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

export const config = Object.freeze({
  root,
  isProd,
  port,
  host: env.HOST || '127.0.0.1',
  dataDir: path.resolve(env.DATA_DIR || path.join(root, 'data')),
  publicDir: path.join(root, 'public'),
  // Solo confiar en X-Forwarded-For si hay un proxy propio delante.
  trustProxy: env.TRUST_PROXY === '1',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === '1' : isProd,
  // Si no se define, se genera uno aleatorio por proceso (suficiente para la pasarela sandbox).
  webhookSecret: env.PAYMENT_WEBHOOK_SECRET || crypto.randomBytes(32).toString('hex'),
  internalUrl: env.INTERNAL_URL || `http://127.0.0.1:${port}`,
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  seedDemo: env.SEED_DEMO !== '0',
  sessionIdleMs: 2 * 60 * 60 * 1000,
  sessionMaxMs: 12 * 60 * 60 * 1000,
  maxBody: 100 * 1024,
  maxUpload: 2 * 1024 * 1024,
  pendingOrderTtlMs: 30 * 60 * 1000,
  // scrypt, parámetros recomendados por OWASP (N=2^15, r=8, p=3)
  scrypt: { N: 2 ** 15, r: 8, p: 3 },
});
