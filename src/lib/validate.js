export const parseId = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null);

export const isEmail = (e) =>
  typeof e === 'string' && e.length <= 254 && /^[^\s@<>()"',;:\\]+@[^\s@<>()"',;:\\]+\.[^\s@<>()"',;:\\]{2,}$/.test(e);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** Texto saneado: recorta, normaliza, rechaza caracteres de control. Devuelve null si no cumple. */
export function text(v, { min = 0, max = 255, multiline = false } = {}) {
  if (typeof v !== 'string') return min === 0 ? '' : null;
  let s = v.normalize('NFC').replace(/\r\n/g, '\n').trim();
  if (CONTROL.test(s) || (!multiline && /[\n\t]/.test(s))) return null;
  if (s.length < min || s.length > max) return null;
  return s;
}

export function intRange(v, min, max) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  if (!/^-?\d{1,9}$/.test(String(v))) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

/** "12.50" -> 1250 */
export function parsePrice(v) {
  if (typeof v !== 'string' || !/^\d{1,7}([.,]\d{1,2})?$/.test(v.trim())) return null;
  const [i, d = ''] = v.trim().replace(',', '.').split('.');
  return Number(i) * 100 + Number(d.padEnd(2, '0'));
}
