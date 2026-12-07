# Snap

Acortador de URLs con analíticas. Proyecto en desarrollo: funciona el servicio de  el acortador (con alias personalizados), la autenticación, el registro de clicks, un dashboard de rendimiento, la documentación Swagger y una interfaz web (login, registro y dashboard).

**Stack:** Node.js + Express 5 + TypeScript (estricto), SQLite con `better-sqlite3` (sin ORM), autenticación con JWT (`jsonwebtoken`) y passwords hasheados con `bcryptjs`, Vitest + supertest, módulos ESM.

## Requisitos

- Node.js **>= 24** (ver `.nvmrc`). `better-sqlite3` 13 falla en Node 22.12.

## Puesta en marcha

```bash
npm install
npm run dev      # servidor con recarga (tsx watch)
npm run build    # compila a dist/
npm start        # ejecuta dist/server.js
npm test         # tests con Vitest
npm run typecheck
```

## Configuración

Se centraliza en [src/config.ts](src/config.ts), que lee `process.env` y valida al arrancar.

| Variable        | Por defecto           | Notas                                                                 |
| --------------- | --------------------- | --------------------------------------------------------------------- |
| `PORT`          | `3000`                | Entero entre 1 y 65535.                                               |
| `NODE_ENV`      | `development`         | Cualquier valor distinto de `production` = desarrollo.                |
| `DATABASE_FILE` | `snap.db`             | **Obligatoria en producción**; si falta, el arranque falla.           |
| `JWT_SECRET`    | secreto de desarrollo | **Obligatoria en producción**; si falta, el arranque falla. Firma los JWT. |

## Interfaz web

Con el servidor en marcha, abre **http://localhost:3000/**. Es una SPA de HTML + JavaScript vanilla (módulos ES, sin build ni dependencias) servida por Express desde [public/](public/), con rutas por hash (`#/login`, `#/register`, `#/dashboard`). Usa la misma API, en el mismo origen, así que no hay CORS.

Pantallas actuales:

- **Login y registro** (`#/login`, `#/register`): usan `POST /auth/login` y `POST /auth/register`. Al entrar, el token JWT y el usuario se guardan en `localStorage` y se redirige al dashboard.
- **Dashboard** (`#/dashboard`, requiere sesión; sin token redirige a login): estadísticas (URLs, clicks totales, URLs sin clicks, media por URL y tendencia frente al periodo anterior, con selector de 7/30/90 días), formulario para **crear una URL con alias opcional** y tabla paginada (10 por página) de **tus** URLs con sus clicks y un botón para copiar el enlace corto. Se alimenta de `GET /dashboard` y `POST /urls`. Si el token caduca, vuelve a login con un aviso.

Notas:

- Todavía no incluye gráfica de la serie diaria ni editar/borrar URLs desde la interfaz (la API sí lo permite).
- Los periodos de las estadísticas son días **UTC**.
- La sesión se guarda en `localStorage` (`snap.session`); si cualquier petición autenticada recibe `401`, se borra y se vuelve a login.
- Los errores se muestran en claro (credenciales incorrectas, email ya registrado, validación por campo, servidor caído...).
- Seguridad: el contenido de usuario se inserta siempre como texto (nunca `innerHTML`), la página declara una CSP propia (`script-src 'self'`, sin scripts ni estilos en línea) y los archivos o carpetas de la raíz de `public/` con nombre de alias válido (como `css` o `js`) deben estar en la lista de alias reservados, porque chocarían con `GET /:code`.
- El JS del navegador se comprueba con TypeScript (`checkJs`, [tsconfig.web.json](tsconfig.web.json)) dentro de `npm run typecheck`.

## Documentación de la API (Swagger)

Con el servidor en marcha:

- **http://localhost:3000/docs**: Swagger UI interactivo para consultar y probar los endpoints.
- **http://localhost:3000/openapi.json**: la especificación OpenAPI 3.0 en bruto (para importar en Postman, generar clientes, etc.).

Para probar los endpoints protegidos: haz `POST /auth/register` (o `/auth/login`), copia el `token` de la respuesta, pulsa **Authorize** y pégalo. La especificación vive en [src/modules/docs/openapi.ts](src/modules/docs/openapi.ts); `tests/docs.test.ts` comprueba que cada operación documentada existe en la aplicación, así que al añadir o quitar un endpoint hay que actualizarla.

## Endpoints

Los errores siempre tienen la forma `{"error":{"code":"...","message":"..."}}`.

| Método | Ruta             | Auth | Descripción y respuestas                                                                                   |
| ------ | ---------------- | ---- | ---------------------------------------------------------------------------------------------------------- |
| GET    | `/health`        | No   | `200 {"status":"ok","uptime":<segundos>}`                                                                  |
| POST   | `/auth/register` | No   | Body `{email,password,name}` → `201 {user,token}`. `400` datos inválidos, `409` email ya registrado.       |
| POST   | `/auth/login`    | No   | Body `{email,password}` → `200 {user,token}`. `400` faltan campos, `401` credenciales incorrectas.         |
| POST   | `/urls`          | **Sí** | Body `{"url", "alias"?}` (solo http/https, máx. 2048 caracteres) → `201 {code,url,userId,shortUrl,createdAt}`. `400` URL o alias inválidos, `401` sin token, `409` alias ya en uso. |
| PATCH  | `/urls/:code`    | **Sí** | Body `{"url"}` → `200` con la URL actualizada (el código no cambia). `400` URL inválida, `403` si es de otro usuario, `404` si no existe, `401` sin token. |
| DELETE | `/urls/:code`    | **Sí** | `204` si la URL es tuya. `403` si es de otro usuario, `404` si no existe, `401` sin token.                 |
| GET    | `/dashboard`     | **Sí** | Vista general de **tus** URLs y su rendimiento (ver más abajo). Query: `days` (7, 30 o 90; por defecto 30), `limit` (1–100; por defecto 50), `offset`. `400` parámetros inválidos, `401` sin token. |
| GET    | `/urls`          | No   | `200 {"urls":[...]}` con las URLs de **todos** los usuarios, la más reciente primero.                      |
| GET    | `/:code`         | No   | `302` a la URL original; `404` si el código no existe o tiene formato incorrecto.                          |

### Autenticación

- Se envía el token en la cabecera `Authorization: Bearer <token>`.
- `register` y `login` devuelven `{ user: {id,email,name,createdAt}, token }`. El hash del password nunca se expone.
- El **JWT** (HS256) lleva el id del usuario en `sub` y **expira a las 24 horas**.
- El **email** se normaliza a minúsculas (`Ana@X.com` y `ana@x.com` son el mismo usuario).
- El **password** debe tener al menos 8 caracteres y se guarda con bcrypt.
- Un email inexistente y un password incorrecto devuelven la misma respuesta `401` ("Credenciales inválidas").
- El middleware ([auth.middleware.ts](src/modules/auth/auth.middleware.ts)) responde `401` si el token falta, está malformado, expirado, firmado con otro secreto, no está firmado (`alg: none`) o su usuario ya no existe. Si es válido, adjunta el usuario a `req.user`.

### Dashboard

`GET /dashboard?days=30&limit=50&offset=0` (Bearer token). Cada usuario solo ve lo suyo.

```json
{
  "period": { "days": 30, "from": "2026-11-06", "to": "2026-12-05" },
  "totals": { "urls": 12, "clicks": 340, "urlsWithoutClicks": 3, "avgClicksPerUrl": 28.3 },
  "trend": {
    "clicks": 120, "previousClicks": 90, "change": 30, "changePercent": 33.3,
    "daily": [ { "date": "2026-11-06", "clicks": 4 }, "... exactamente `days` elementos ..." ]
  },
  "urls": {
    "total": 12, "limit": 50, "offset": 0,
    "items": [ { "code": "aB3xK9z", "url": "https://example.com/", "shortUrl": "http://localhost:3000/aB3xK9z",
                 "createdAt": "2026-11-20T10:00:00.000Z", "totalClicks": 55, "periodClicks": 20 } ]
  }
}
```

- `totals` es de por vida. `trend` compara el periodo actual con el anterior de la misma duración; `changePercent` es `null` si el anterior no tuvo clicks.
- Los periodos se alinean a **días UTC**: el actual son los últimos `days` días naturales incluido hoy (parcial), y `daily` los rellena todos, con 0 si no hubo clicks.
- `urls.items` va paginada, la más reciente primero.
- Un usuario sin URLs recibe todo a cero.

### Clicks

- Cada `GET /:code` que redirige registra un click. `HEAD` y los `404` no cuentan, y un fallo al registrar el click nunca impide la redirección.

### URLs

- Sin alias, el código corto tiene 7 caracteres base62, generados con `crypto.randomInt`; si colisiona se reintenta hasta 5 veces.
- **Alias personalizado (opcional):** `alias` en `POST /urls` pasa a ser el código corto (`/mi-enlace`). Entre 3 y 32 caracteres: letras, números, `-` y `_`; distingue mayúsculas; vacío o ausente = código aleatorio. Si ya existe (de cualquier usuario) devuelve `409`. No se admiten palabras reservadas, que son el primer segmento de rutas reales y quedarían ocultas: `auth`, `urls`, `dashboard`, `health`, `docs`, `css`, `js`, `api`, `admin` (`400`). Un alias se puede modificar y borrar igual que cualquier otra URL.
- Cada URL queda asociada al usuario que la creó (`user_id`). Solo su propietario puede modificarla (`PATCH`, solo cambia el destino; el código se mantiene) o borrarla.

## Base de datos

SQLite, abierta con `openDatabase()` ([src/shared/db.ts](src/shared/db.ts)): modo WAL y claves foráneas activadas. `createApp(db)` recibe la conexión; sin argumento usa una base en memoria (tests) y `server.ts` pasa la real.

```sql
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE urls (
  code       TEXT PRIMARY KEY,
  url        TEXT NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  click_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE clicks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT NOT NULL REFERENCES urls (code) ON DELETE CASCADE,
  clicked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
```

- `users` se crea en `openDatabase`; `urls` y `clicks` las crea el módulo de URLs al montarse. Todas con `CREATE TABLE IF NOT EXISTS`.
- Borrar un usuario borra sus URLs, y borrar una URL borra sus clicks (`ON DELETE CASCADE`).
- `urls.click_count` es un contador denormalizado: `recordClick` inserta el click y lo incrementa en una sola transacción, de modo que los totales de por vida no recorren `clicks`.
- **Índices:** `idx_clicks_code_time (code, clicked_at)` para los clicks por URL y rango de fechas; `idx_urls_user_created (user_id, created_at)` para el listado paginado de un usuario; `idx_urls_created_at (created_at)`.
- **Migraciones automáticas** al arrancar: si `urls` no tiene `user_id` se añade (las filas antiguas quedan sin propietario y nadie puede modificarlas ni borrarlas, `403`); si no tiene `click_count` se añade y se rellena con los clicks existentes.

## Comportamiento transversal

- **Logging:** cada petición se imprime con `console.log` como `GET /health → 200 (12ms)`. No se registran body ni query string.
- **404:** rutas inexistentes devuelven `{"error":{"code":"not_found","message":"..."}}`.
- **Errores:** el handler global devuelve 500 con un mensaje genérico. Fuera de producción añade `error.detail` con el mensaje real; en producción nunca. También mapea JSON malformado a `400 invalid_json` y respeta `HttpError` ([src/shared/errors.ts](src/shared/errors.ts)): `400 bad_request`, `401 unauthorized`, `403 forbidden`, `404 not_found`, `409 conflict`.

## Estructura

```
src/
  app.ts                 createApp(db): middlewares y rutas
  server.ts              arranque (listen)
  config.ts              configuración tipada
  modules/
    health/              GET /health
    auth/                register/login y middleware JWT
      auth.routes.ts       rutas HTTP
      auth.service.ts      registro, login, emisión del JWT
      auth.repository.ts   SQL sobre `users`
      auth.middleware.ts   requireAuth (Bearer token → req.user)
    urls/                acortador (tabla `urls`)
      urls.routes.ts       rutas HTTP (POST/PATCH/DELETE protegidas) y redirect con registro de click
      urls.service.ts      validación, código aleatorio, alias, permisos de modificación/borrado
      urls.repository.ts   SQL, esquema de `urls` y `clicks`, registro de clicks
    docs/                Swagger UI (/docs) y especificación OpenAPI (/openapi.json)
    dashboard/           GET /dashboard (solo lectura)
      dashboard.routes.ts      ruta protegida y parámetros
      dashboard.service.ts     periodos UTC, serie diaria, variación
      dashboard.repository.ts  queries de agregación
  shared/
    db.ts                apertura de SQLite (better-sqlite3) y tabla `users`
    errors.ts            HttpError y helpers
    error-handler.ts     404 y manejador global de errores
    request-logger.ts    logging de peticiones
public/                  interfaz web (SPA vanilla, sin build)
  index.html             CSP, <nav id="nav"> y <main id="app">
  css/styles.css         estilos (login, dashboard, tabla responsive)
  js/
    main.js              punto de entrada
    app.js               router por hash, guardas de sesión y navegación
    session.js           sesión en localStorage y mensajes flash
    api.js               cliente de la API (Bearer, ApiError, 401 → login)
    dom.js               helper h() para crear nodos sin innerHTML
    format.js            números, porcentajes, fechas y safeHref
    views/auth.js        login y registro
    views/dashboard.js   estadísticas, alta de URLs con alias y tabla paginada
tests/                   tests de Vitest (unitarios, integración con supertest y de la interfaz con jsdom)
  helpers/web.ts         utilidades para los tests de la interfaz (entorno jsdom contra el servidor real)
```
