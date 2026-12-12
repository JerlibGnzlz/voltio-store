import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';

const scrypt = promisify(crypto.scrypt);
const KEYLEN = 64;
const MAXMEM = 128 * 1024 * 1024;

export async function hashPassword(password) {
  const { N, r, p } = config.scrypt;
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { N, r, p, maxmem: MAXMEM });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isInteger) || N > 2 ** 17 || r > 16 || p > 16) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  const key = await scrypt(password.normalize('NFKC'), salt, expected.length, { N, r, p, maxmem: MAXMEM });
  return crypto.timingSafeEqual(key, expected);
}

// Hash ficticio: se verifica contra él cuando el email no existe para igualar tiempos de respuesta.
export const DUMMY_HASH = await hashPassword(crypto.randomBytes(16).toString('hex'));

const COMMON = new Set(['password123', '1234567890', 'qwertyuiop', 'contraseña1', 'password1234', '12345678910', 'abcdefghij']);

/** Devuelve un mensaje de error o null si la contraseña es aceptable (NIST 800-63B: longitud > composición). */
export function passwordProblem(password, email) {
  if (typeof password !== 'string') return 'Contraseña inválida.';
  if (password.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (password.length > 128) return 'La contraseña no puede superar 128 caracteres.';
  if (COMMON.has(password.toLowerCase()) || /^(.)\1+$/.test(password)) return 'Esa contraseña es demasiado común.';
  if (email && password.toLowerCase() === email.toLowerCase()) return 'La contraseña no puede ser tu email.';
  return null;
}
