// Limitador en memoria (ventana fija). Para varias instancias usar un almacén compartido (p. ej. Redis).
const buckets = new Map();

/** Devuelve true si la petición está permitida. */
export function allow(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  return b.count <= limit;
}

/** Cuenta actual de una clave sin incrementarla. */
export function peek(key) {
  const b = buckets.get(key);
  return b && b.reset > Date.now() ? b.count : 0;
}

/** Incrementa una clave (para contar solo eventos fallidos). */
export function record(key, windowMs) {
  allow(key, Infinity, windowMs);
}

setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
}, 60_000).unref();
