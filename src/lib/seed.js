import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { config } from '../config.js';
import { hashPassword, passwordProblem } from './password.js';
import { isEmail } from './validate.js';

const PRODUCTS = [
  ['Auriculares Bluetooth Aura', 'Auriculares inalámbricos con cancelación de ruido y 30 h de batería.', 7990, 25, 'Audio', '#3b82f6'],
  ['Altavoz Portátil Brisa', 'Altavoz resistente al agua con sonido 360°.', 4990, 40, 'Audio', '#06b6d4'],
  ['Teclado Mecánico Forja', 'Teclado mecánico compacto con switches táctiles.', 8990, 15, 'Periféricos', '#8b5cf6'],
  ['Ratón Ergonómico Pulso', 'Ratón vertical inalámbrico para largas jornadas.', 3990, 50, 'Periféricos', '#a855f7'],
  ['Monitor 27" Nítido', 'Panel IPS 2K de 75 Hz con marcos delgados.', 21990, 8, 'Pantallas', '#10b981'],
  ['Webcam HD Claro', 'Webcam 1080p con micrófono integrado y tapa de privacidad.', 5490, 30, 'Periféricos', '#14b8a6'],
  ['Cargador GaN 65W', 'Cargador compacto con dos puertos USB-C.', 3490, 60, 'Energía', '#f59e0b'],
  ['Batería Externa 20000', 'Power bank de 20000 mAh con carga rápida.', 4290, 35, 'Energía', '#f97316'],
  ['Smartwatch Tempo', 'Reloj inteligente con GPS y monitor de sueño.', 12990, 12, 'Wearables', '#ef4444'],
  ['Pulsera Fit Ligera', 'Pulsera de actividad con 14 días de autonomía.', 2990, 70, 'Wearables', '#ec4899'],
  ['Hub USB-C 7 en 1', 'Hub con HDMI 4K, lector SD y Ethernet.', 4590, 45, 'Accesorios', '#64748b'],
  ['Mochila Urbana Nómada', 'Mochila impermeable con compartimento acolchado para portátil.', 5990, 20, 'Accesorios', '#78716c'],
];

function svg(name, color) {
  const esc = name.replace(/[&<>"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360" role="img" aria-label="${esc}">
<rect width="480" height="360" fill="${color}"/><circle cx="240" cy="150" r="70" fill="#fff" fill-opacity=".25"/>
<text x="240" y="290" font-family="sans-serif" font-size="24" fill="#fff" text-anchor="middle">${esc}</text></svg>\n`;
}

export async function seed() {
  const imgDir = path.join(config.publicDir, 'img');
  fs.mkdirSync(imgDir, { recursive: true });
  fs.writeFileSync(path.join(imgDir, 'placeholder.svg'), svg('Sin imagen', '#94a3b8'));

  if (config.seedDemo && db.prepare('SELECT COUNT(*) n FROM products').get().n === 0) {
    PRODUCTS.forEach(([name, desc, price, stock, cat, color], i) => {
      const file = `p${i + 1}.svg`;
      fs.writeFileSync(path.join(imgDir, file), svg(name, color));
      db.prepare('INSERT INTO products (name,description,price_cents,stock,category,image,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(name, desc, price, stock, cat, `/static/img/${file}`, Date.now());
    });
    const ins = db.prepare('INSERT OR IGNORE INTO coupons (code,percent,active,expires_at,max_uses) VALUES (?,?,?,?,?)');
    ins.run('BIENVENIDO10', 10, 1, null, null);
    ins.run('VERANO25', 25, 1, null, 1000);
    ins.run('EXPIRADO50', 50, 1, Date.now() - 86_400_000, null);
    console.log('Datos de demostración cargados (cupones: BIENVENIDO10, VERANO25, EXPIRADO50).');
  }

  if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
    let email = config.adminEmail;
    let password = config.adminPassword;
    let generated = false;
    if (!email || !password) {
      if (config.isProd) throw new Error('En producción define ADMIN_EMAIL y ADMIN_PASSWORD para crear el primer administrador.');
      email = 'admin@voltio.local';
      password = crypto.randomBytes(12).toString('base64url');
      generated = true;
    }
    if (!isEmail(email) || passwordProblem(password, email) || password.length < 12) {
      throw new Error('ADMIN_EMAIL inválido o ADMIN_PASSWORD con menos de 12 caracteres.');
    }
    db.prepare("INSERT INTO users (email,password_hash,role,name,created_at) VALUES (?,?,'admin','Administrador',?)")
      .run(email.toLowerCase(), await hashPassword(password), Date.now());
    console.log(generated
      ? `\n[DEV] Admin creado: ${email}  contraseña: ${password}  (se muestra una sola vez)\n`
      : `Administrador creado: ${email}`);
  }
}
