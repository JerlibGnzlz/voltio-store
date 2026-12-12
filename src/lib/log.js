// Log estructurado (una línea JSON por evento). Nunca registrar contraseñas, tokens ni datos de tarjeta.
export function log(event, fields = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));
}
