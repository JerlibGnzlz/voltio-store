# ⚡ Voltio Store

Tienda en línea de tecnología y accesorios (audio, periféricos, pantallas, energía y wearables) construida con **seguridad desde el diseño** siguiendo el **OWASP Top 10**.

- **Cero dependencias externas.** Solo módulos nativos de Node.js (`node:http`, `node:sqlite`, `node:crypto`). No hay `npm install` ni cadena de suministro que auditar.
- **Sin JavaScript en el navegador.** Permite una CSP muy estricta (`default-src 'none'`).
- **Pagos con confirmación del lado del servidor.** Una orden pasa a *Pagada* solo con un webhook firmado (HMAC).

## Contenido

- [Funcionalidades](#funcionalidades)
- [Inicio rápido](#inicio-rápido)
- [Pasarela de pago sandbox](#pasarela-de-pago-sandbox)
- [Seguridad (OWASP Top 10)](#seguridad-owasp-top-10)
- [Variables de entorno](#variables-de-entorno)
- [Despliegue](#despliegue)
- [Estructura](#estructura)
- [Limitaciones](#limitaciones)

## Funcionalidades

| # | Función | Ruta |
|---|---------|------|
| 1 | Registro, login y logout de clientes | `/register`, `/login`, `POST /logout` |
| 2 | Catálogo (12 productos) con búsqueda, categoría y orden | `/?q=&category=&sort=` |
| 3 | Detalle de producto con precio, stock e imagen | `/products/:id` |
| 4 | Carrito: agregar, cambiar cantidad y quitar. Total calculado en el servidor | `/cart` |
| 5 | Cupones de descuento | `/cart` |
| 6 | Checkout con pago sandbox y confirmación en el servidor | `/checkout` |
| 7 | Mis pedidos: cada cliente ve solo los suyos | `/orders` |
| 8 | Perfil con dirección de envío, reflejada en el pedido | `/profile` |
| 9 | Reseñas de productos con texto libre | `/products/:id` |
| 10 | Panel admin: CRUD de productos con imagen, precios y todos los pedidos | `/admin` |

**Cupones de demostración:** `BIENVENIDO10` (10 %). `EXPIRADO50` está expirado y se rechaza. Los cupones de campañas reales no deben guardarse en el repositorio.

## Inicio rápido

Requisitos: **Node.js 22.5 o superior** (probado en Node 24).

```bash
git clone https://github.com/JerlibGnzlz/voltio-store.git
cd voltio-store
npm start        # http://127.0.0.1:3000
```

En desarrollo, la primera vez se crea el administrador `admin@voltio.local` con una **contraseña aleatoria que se imprime una sola vez** en la consola. Los datos se guardan en `data/` (SQLite e imágenes subidas), que no se versiona.

## Pagos

La app soporta dos modos. Si defines `STRIPE_SECRET_KEY` se usa **Stripe**. Si no, la **pasarela sandbox** integrada.

### Stripe (modo de pruebas o real)

El cliente paga en **Stripe Checkout** (página alojada), así que los datos de tarjeta nunca llegan a este servidor. La orden pasa a *Pagada* solo cuando llega el webhook firmado `checkout.session.completed` a `POST /webhooks/stripe`, con `payment_status=paid`, moneda USD e importe igual al de la orden.

1. Crea una cuenta en Stripe y activa el modo de pruebas.
2. Copia la clave secreta de prueba (`sk_test_...`) en Developers → API keys.
3. Registra un endpoint en Developers → Webhooks con la URL `https://TU-DOMINIO/webhooks/stripe` y los eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` y `checkout.session.expired`. Copia su secreto (`whsec_...`).
4. Define las variables en el servidor (nunca en el repositorio):

```bash
STRIPE_SECRET_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_... APP_URL=https://TU-DOMINIO npm start
```

En local puedes reenviar los eventos con la CLI de Stripe: `stripe listen --forward-to localhost:3000/webhooks/stripe` (te muestra el `whsec_` que debes usar). Tarjeta de prueba: `4242 4242 4242 4242`, cualquier fecha futura y CVC.

En modo Stripe, la pasarela sandbox y su webhook quedan desactivados (responden 404).

### Pasarela sandbox (sin claves)

Simula un proveedor externo. No se realizan cobros reales ni se guardan datos de tarjeta.

| Tarjeta | Resultado |
|---------|-----------|
| `4242 4242 4242 4242` | Pago aprobado |
| `4000 0000 0000 0002` | Pago rechazado |

Flujo:

1. `POST /checkout` crea la orden en estado *pendiente* con precios y dirección congelados, y reserva el stock.
2. El cliente paga en `/sandbox/pay/:ref`.
3. La pasarela llama al servidor en `POST /webhooks/payments` con una firma HMAC-SHA256.
4. La orden pasa a *Pagada* solo si la firma es válida (con ventana anti-replay de 5 min), el pago está pendiente y el importe coincide con la orden.

El navegador no puede marcar una orden como pagada. Si el pago falla o la orden expira (30 min), se devuelven el stock y el cupón. Para usar Stripe o Mercado Pago, se sustituye la página `sandbox/pay` por su checkout alojado y se conserva el mismo webhook.

## Seguridad (OWASP Top 10)

| Riesgo | Controles |
|--------|-----------|
| **A01** Control de acceso | Denegado por defecto. Rutas admin con rol verificado en el servidor (cliente → 403). Pedidos filtrados por la sesión (ajeno → 404, anti-IDOR). El rol se fija en el servidor al registrarse. |
| **A02** Criptografía | Contraseñas con scrypt (N=2¹⁵, r=8, p=3) y sal única. Ids de sesión de 256 bits y solo se guarda su hash. Comparaciones en tiempo constante. HSTS y cookie `Secure` en producción. |
| **A03** Inyección | SQL parametrizado (con `LIKE` escapado). Plantillas con escape automático y CSP sin scripts ni estilos en línea. |
| **A04** Diseño inseguro | Precios, totales, cupones y stock solo en el servidor, en centavos enteros. Stock reservado en transacción atómica. Límites de tasa. |
| **A05** Configuración | CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP y CORP. Sin cabeceras `Server` ni `X-Powered-By`. Errores sin trazas. Sin credenciales por defecto. Solo GET, HEAD y POST. |
| **A06** Componentes vulnerables | Cero dependencias de terceros. |
| **A07** Autenticación | Mensajes genéricos, tiempo constante, 5 intentos por 15 min por IP y email, 20 fallos por cuenta (independiente de la IP), registro con respuesta idéntica exista o no el correo, nueva sesión al entrar (anti-fixation), logout que destruye la sesión, expiración por inactividad (2 h) y absoluta (12 h), cookie `HttpOnly; SameSite=Lax`. |
| **A08** Integridad | Webhook firmado e idempotente. Token CSRF por sesión y validación de `Origin` y `Sec-Fetch-Site` en cada POST. |
| **A09** Registro y monitoreo | Log JSON de login, fallos, 403, CSRF, cambios de precio y pagos. Nunca se registran contraseñas ni tarjetas. |
| **A10** SSRF | La única petición saliente va a la URL interna fija del propio servidor. |

**Subida de imágenes:** solo PNG, JPG y WEBP, verificados por su firma binaria y no por el nombre ni el `Content-Type`. Máximo 2 MB, nombre aleatorio y servidas con `nosniff`. Se rechaza SVG.

## Variables de entorno

| Variable | Descripción | Por defecto |
|----------|-------------|-------------|
| `NODE_ENV` | `production` activa cookie `__Host-` con `Secure` y HSTS | desarrollo |
| `PORT` / `HOST` | Puerto y dirección de escucha | `3000` / `127.0.0.1` |
| `TRUST_PROXY` | `1` si hay un proxy propio delante (usa `X-Forwarded-For`) | `0` |
| `TRUST_PROXY_HOPS` | Cuántos proxies propios hay delante. La IP se lee **desde la derecha** de `X-Forwarded-For`, porque la izquierda la puede inventar el cliente. Si es menor que el real, varios usuarios comparten IP (seguro pero estricto). Si es mayor, se puede falsificar. Ajústalo mirando el campo `xff` de los registros `auth.login_failed` | `1` |
| `COOKIE_SECURE` | Fuerza el atributo `Secure` | `1` en producción |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Primer administrador (contraseña de al menos 12 caracteres). **Obligatorias en producción** | aleatoria en desarrollo |
| `PAYMENT_WEBHOOK_SECRET` | Firma de webhooks de la pasarela sandbox (al menos 32 caracteres) | aleatoria por proceso |
| `STRIPE_SECRET_KEY` | Clave secreta de Stripe (`sk_test_...`). Activa el modo Stripe | sin definir |
| `STRIPE_WEBHOOK_SECRET` | Secreto del endpoint de webhook (`whsec_...`). Obligatorio con Stripe | sin definir |
| `APP_URL` | URL pública de la tienda (`https://...`). Obligatoria con Stripe | sin definir |
| `SEED_DEMO` | `0` para no cargar productos ni cupones de demostración | `1` |
| `DATA_DIR` | Carpeta de datos | `./data` |

Las variables se definen en el entorno del servidor. La app no lee archivos `.env`. Consulta `.env.example`.

## Despliegue

```bash
NODE_ENV=production HOST=0.0.0.0 TRUST_PROXY=1 \
ADMIN_EMAIL=admin@tu-dominio.com ADMIN_PASSWORD='<mínimo 12 caracteres>' \
PAYMENT_WEBHOOK_SECRET='<mínimo 32 caracteres>' npm start
```

- Sirve la app detrás de **HTTPS** (proxy o ingress con TLS). Sin HTTPS no se puede iniciar sesión en producción.
- No subas credenciales al repositorio: usa el gestor de secretos de tu plataforma.
- Respalda la carpeta `data/`.

### Render (despliegue rápido)

1. En [Render](https://dashboard.render.com/blueprints) elige **New → Blueprint** y conecta este repositorio.
2. Render lee `render.yaml` y te pide `ADMIN_EMAIL` y `ADMIN_PASSWORD` (mínimo 12 caracteres). `PAYMENT_WEBHOOK_SECRET` se genera solo.
3. Al terminar tendrás una URL `https://...onrender.com` con HTTPS.

En el plan gratuito el disco es temporal: los datos se borran al reiniciar (el admin y los productos de demostración se recrean). Para conservarlos, usa un plan de pago con un disco en `/var/data` y `DATA_DIR=/var/data`.

## Estructura

```
src/
├── server.js        # servidor, cabeceras, sesión, CSRF, límites
├── config.js
├── lib/             # db, sesión, contraseñas, carrito, pedidos, pagos, validación
└── routes/          # auth, catálogo, carrito, checkout, pedidos, perfil, admin
public/              # CSS e imágenes de demostración
```

## Limitaciones

- El límite de tasa está en memoria de un solo proceso, y SQLite sirve para una instancia. Para escalar hay que usar Redis y PostgreSQL.
- `node:sqlite` aún está en desarrollo activo: fija la versión de Node al desplegar.
- No hay verificación de email ni recuperación de contraseña. Si se agregan, usa tokens aleatorios de un solo uso con caducidad.
- Antes de producción real: cambiar Stripe a claves reales, WAF o CDN, MFA para administradores y logs centralizados.

## Licencia

Proyecto educativo. Define la licencia que prefieras antes de publicarlo.
