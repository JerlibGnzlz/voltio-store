import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from '../config.js';

// Con Secure se usa el prefijo __Host- (obliga Secure, Path=/ y sin Domain).
export const COOKIE_NAME = config.cookieSecure ? '__Host-sid' : 'sid';
const hashId = (id) => crypto.createHash('sha256').update(id).digest('hex');
const ID_RE = /^[A-Za-z0-9_-]{43}$/;

export function parseCookies(header = '') {
  const out = Object.create(null);
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** El id de sesión solo vive en la cookie; en la BD se guarda su hash SHA-256. */
export function loadSession(req) {
  const id = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!id || !ID_RE.test(id)) return null;
  const key = hashId(id);
  const row = db.prepare('SELECT data, created_at, expires_at FROM sessions WHERE id_hash = ?').get(key);
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at < now || row.created_at + config.sessionMaxMs < now) {
    db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(key);
    return null;
  }
  // Expiración deslizante, sin escribir en cada petición.
  if (row.expires_at - now < config.sessionIdleMs - 5 * 60 * 1000) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE id_hash = ?').run(now + config.sessionIdleMs, key);
  }
  return { id, data: JSON.parse(row.data), dirty: false };
}

export function createSession(data = {}) {
  const id = crypto.randomBytes(32).toString('base64url');
  data.csrf = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (id_hash, data, created_at, expires_at) VALUES (?,?,?,?)').run(
    hashId(id), JSON.stringify(data), now, now + config.sessionIdleMs);
  return { id, data, dirty: false };
}

export function saveSession(s) {
  db.prepare('UPDATE sessions SET data = ? WHERE id_hash = ?').run(JSON.stringify(s.data), hashId(s.id));
  s.dirty = false;
}

export function destroySession(s) {
  if (s) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hashId(s.id));
}

export function cookieHeader(id) {
  return `${COOKIE_NAME}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(config.sessionMaxMs / 1000)}${config.cookieSecure ? '; Secure' : ''}`;
}

export function clearCookieHeader() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.cookieSecure ? '; Secure' : ''}`;
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ? OR created_at < ?').run(Date.now(), Date.now() - config.sessionMaxMs);
}
