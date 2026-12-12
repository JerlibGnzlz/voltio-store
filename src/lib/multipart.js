import { HttpError } from './errors.js';

/** Parser multipart/form-data mínimo con límites estrictos. */
export function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]{1,70})"|([^;\s]{1,70}))/i.exec(contentType || '');
  if (!m) throw new HttpError(400, 'Solicitud inválida');
  const boundary = Buffer.from('--' + (m[1] || m[2]));
  const fields = Object.create(null);
  const files = Object.create(null);
  let pos = buf.indexOf(boundary);
  let parts = 0;
  while (pos !== -1) {
    let start = pos + boundary.length;
    if (buf.subarray(start, start + 2).toString('latin1') === '--') break;
    start += 2; // CRLF tras el boundary
    const next = buf.indexOf(boundary, start);
    if (next === -1) throw new HttpError(400, 'Solicitud inválida');
    if (++parts > 20) throw new HttpError(400, 'Demasiadas partes');
    const part = buf.subarray(start, next - 2);
    const hEnd = part.indexOf('\r\n\r\n');
    if (hEnd === -1) throw new HttpError(400, 'Solicitud inválida');
    const head = part.subarray(0, hEnd).toString('latin1');
    const data = part.subarray(hEnd + 4);
    const cd = /content-disposition:[^\r\n]*?\bname="([^"]{1,64})"(?:[^\r\n]*?\bfilename="([^"]{0,255})")?/i.exec(head);
    if (!cd) throw new HttpError(400, 'Solicitud inválida');
    if (cd[2] !== undefined) {
      if (data.length > 0) files[cd[1]] = { filename: cd[2], data };
    } else {
      fields[cd[1]] = data.toString('utf8');
    }
    pos = next;
  }
  return { fields, files };
}

/** Detecta el tipo real por firma (magic bytes); ignora el nombre y el Content-Type del cliente. */
export function sniffImage(data) {
  if (data.length > 12 && data[0] === 0x89 && data.subarray(1, 4).toString() === 'PNG') return 'png';
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (data.length > 12 && data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
