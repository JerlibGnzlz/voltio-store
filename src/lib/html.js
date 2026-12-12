// Plantillas con escape automático (A03/XSS): todo valor interpolado se escapa salvo que sea Raw.
class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = (v) => String(v).replace(/[&<>"'`]/g, (c) => MAP[c]);
export const raw = (s) => new Raw(String(s));
export const isRaw = (v) => v instanceof Raw;

function render(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return esc(v);
}

/** html`<p>${valor}</p>`: usar siempre atributos entre comillas dobles. */
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += render(vals[i]) + strings[i + 1];
  return new Raw(out);
}

export const money = (cents) => `$${(cents / 100).toFixed(2)} USD`;
export const fmtDate = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
