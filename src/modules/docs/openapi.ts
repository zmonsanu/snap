/**
 * Especificación OpenAPI 3.0 de la API de Snap.
 * Mantenla sincronizada con las rutas: `tests/docs.test.ts` comprueba que cada operación
 * documentada existe de verdad en la aplicación.
 */

const err = (description: string, example: { code: string; message: string }) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' }, example: { error: example } } },
});

const unauthorized = err('Falta el token, es inválido o ha expirado', { code: 'unauthorized', message: 'Token inválido' });
const invalid = (message: string) => err('Datos de entrada inválidos', { code: 'bad_request', message });
const codeParam = {
  name: 'code',
  in: 'path',
  required: true,
  description: 'Código corto: 7 caracteres generados, o el alias personalizado (3–32: letras, números, - y _)',
  schema: { type: 'string', pattern: '^[0-9A-Za-z_-]{3,32}$', example: 'aB3xK9z' },
} as const;
const secured = [{ bearerAuth: [] }];

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Snap API',
    version: '1.0.0',
    description:
      'Acortador de URLs con analíticas.\n\n' +
      '**Autenticación:** regístrate con `POST /auth/register` (o inicia sesión con `POST /auth/login`), ' +
      'copia el `token` de la respuesta, pulsa **Authorize** y pégalo. Los endpoints con candado exigen ' +
      '`Authorization: Bearer <token>`; el token expira a las 24 horas.\n\n' +
      'Todos los errores tienen la forma `{ "error": { "code": "...", "message": "..." } }`.',
  },
  servers: [{ url: '/', description: 'Servidor actual' }],
  tags: [
    { name: 'Health', description: 'Estado del servicio' },
    { name: 'Auth', description: 'Registro e inicio de sesión' },
    { name: 'URLs', description: 'Crear, listar, modificar y borrar URLs cortas' },
    { name: 'Redirect', description: 'Visitar un código corto' },
    { name: 'Dashboard', description: 'Rendimiento de tus URLs' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Estado del servicio',
        responses: {
          '200': {
            description: 'El servicio está en marcha',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status', 'uptime'],
                  properties: { status: { type: 'string', example: 'ok' }, uptime: { type: 'number', example: 1234.5 } },
                },
              },
            },
          },
        },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Registrar un usuario',
        description: 'El email se normaliza a minúsculas. El password debe tener al menos 8 caracteres.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RegisterRequest' } } },
        },
        responses: {
          '201': { description: 'Usuario creado', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResult' } } } },
          '400': invalid('El email no es válido'),
          '409': err('El email ya está registrado', { code: 'conflict', message: 'El email ya está registrado' }),
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Iniciar sesión',
        description: 'Un email inexistente y un password incorrecto devuelven exactamente la misma respuesta 401.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
        },
        responses: {
          '200': { description: 'Sesión iniciada', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResult' } } } },
          '400': invalid('El campo "password" es obligatorio y debe ser una cadena'),
          '401': err('Credenciales incorrectas', { code: 'unauthorized', message: 'Credenciales inválidas' }),
        },
      },
    },
    '/urls': {
      post: {
        tags: ['URLs'],
        summary: 'Acortar una URL',
        description:
          'Asocia la URL al usuario autenticado. Si se envía `alias`, ese es el código corto; si no, se genera ' +
          'uno aleatorio de 7 caracteres.',
        security: secured,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateUrlRequest' } } },
        },
        responses: {
          '201': { description: 'URL creada', content: { 'application/json': { schema: { $ref: '#/components/schemas/Url' } } } },
          '400': invalid('Solo se admiten URLs http o https'),
          '401': unauthorized,
          '409': err('El alias ya está en uso', { code: 'conflict', message: 'Ese alias ya está en uso' }),
        },
      },
      get: {
        tags: ['URLs'],
        summary: 'Listar todas las URLs',
        description: 'Público. Devuelve las URLs de **todos** los usuarios, la más reciente primero.',
        responses: {
          '200': {
            description: 'Listado',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['urls'],
                  properties: { urls: { type: 'array', items: { $ref: '#/components/schemas/Url' } } },
                },
              },
            },
          },
        },
      },
    },
    '/urls/{code}': {
      patch: {
        tags: ['URLs'],
        summary: 'Cambiar el destino de una URL propia',
        description: 'El código corto y la fecha de creación no cambian, así que los enlaces ya compartidos siguen funcionando.',
        security: secured,
        parameters: [codeParam],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/UrlRequest' } } },
        },
        responses: {
          '200': { description: 'URL actualizada', content: { 'application/json': { schema: { $ref: '#/components/schemas/Url' } } } },
          '400': invalid('La URL no es válida'),
          '401': unauthorized,
          '403': err('La URL pertenece a otro usuario (o es antigua y no tiene propietario)', { code: 'forbidden', message: 'No puedes modificar una URL que no es tuya' }),
          '404': err('El código no existe', { code: 'not_found', message: 'Código no encontrado' }),
        },
      },
      delete: {
        tags: ['URLs'],
        summary: 'Borrar una URL propia',
        description: 'Borra también todos sus clicks.',
        security: secured,
        parameters: [codeParam],
        responses: {
          '204': { description: 'URL borrada' },
          '401': unauthorized,
          '403': err('La URL pertenece a otro usuario (o es antigua y no tiene propietario)', { code: 'forbidden', message: 'No puedes borrar una URL que no es tuya' }),
          '404': err('El código no existe', { code: 'not_found', message: 'Código no encontrado' }),
        },
      },
    },
    '/{code}': {
      get: {
        tags: ['Redirect'],
        summary: 'Redirigir a la URL original',
        description:
          'Público. Responde `302` con la cabecera `Location`. Cada `GET` registra un click (`HEAD` no). ' +
          'El botón *Try it out* seguirá la redirección y mostrará la página de destino; para ver el `302` usa `curl -i`.',
        parameters: [codeParam],
        responses: {
          '302': {
            description: 'Redirección a la URL original',
            headers: { Location: { description: 'URL de destino', schema: { type: 'string', format: 'uri' } } },
          },
          '404': err('El código no existe o tiene un formato incorrecto', { code: 'not_found', message: 'Código no encontrado' }),
        },
      },
    },
    '/dashboard': {
      get: {
        tags: ['Dashboard'],
        summary: 'Vista general de tus URLs y su rendimiento',
        description:
          'Solo incluye las URLs del usuario autenticado. Los periodos se alinean a días UTC: el actual son los ' +
          'últimos `days` días naturales (incluido hoy, parcial) y se compara con los `days` días anteriores.',
        security: secured,
        parameters: [
          { name: 'days', in: 'query', description: 'Duración del periodo en días', schema: { type: 'integer', enum: [7, 30, 90], default: 30 } },
          { name: 'limit', in: 'query', description: 'URLs por página', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
          { name: 'offset', in: 'query', description: 'URLs a saltar', schema: { type: 'integer', minimum: 0, default: 0 } },
        ],
        responses: {
          '200': { description: 'Dashboard', content: { 'application/json': { schema: { $ref: '#/components/schemas/Dashboard' } } } },
          '400': invalid('El parámetro "days" debe ser uno de: 7, 30, 90'),
          '401': unauthorized,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Token devuelto por /auth/register o /auth/login' },
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'bad_request', description: 'bad_request, invalid_json, unauthorized, forbidden, not_found, conflict, internal_error' },
              message: { type: 'string' },
              detail: { type: 'string', description: 'Solo en errores 500 fuera de producción' },
            },
          },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['email', 'password', 'name'],
        properties: {
          email: { type: 'string', format: 'email', example: 'ana@example.com' },
          password: { type: 'string', minLength: 8, example: 'password123' },
          name: { type: 'string', example: 'Ana' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'ana@example.com' },
          password: { type: 'string', example: 'password123' },
        },
      },
      User: {
        type: 'object',
        required: ['id', 'email', 'name', 'createdAt'],
        properties: {
          id: { type: 'integer', example: 1 },
          email: { type: 'string', format: 'email', example: 'ana@example.com' },
          name: { type: 'string', example: 'Ana' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthResult: {
        type: 'object',
        required: ['user', 'token'],
        properties: {
          user: { $ref: '#/components/schemas/User' },
          token: { type: 'string', description: 'JWT (HS256), expira a las 24 horas' },
        },
      },
      UrlRequest: {
        type: 'object',
        required: ['url'],
        properties: { url: { type: 'string', format: 'uri', maxLength: 2048, example: 'https://example.com/una/ruta/larga' } },
      },
      CreateUrlRequest: {
        type: 'object',
        required: ['url'],
        properties: {
          url: { type: 'string', format: 'uri', maxLength: 2048, example: 'https://example.com/una/ruta/larga' },
          alias: {
            type: 'string',
            minLength: 3,
            maxLength: 32,
            pattern: '^[0-9A-Za-z_-]{3,32}$',
            description: 'Opcional. Código corto personalizado. Distingue mayúsculas y no puede ser una palabra reservada (auth, urls, dashboard, health, docs, css, js, api, admin).',
            example: 'mi-enlace',
          },
        },
      },
      Url: {
        type: 'object',
        required: ['code', 'url', 'userId', 'shortUrl', 'createdAt'],
        properties: {
          code: { type: 'string', example: 'aB3xK9z' },
          url: { type: 'string', format: 'uri', example: 'https://example.com/una/ruta/larga' },
          userId: { type: 'integer', nullable: true, description: 'null en URLs antiguas sin propietario', example: 1 },
          shortUrl: { type: 'string', format: 'uri', example: 'http://localhost:3000/aB3xK9z' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Dashboard: {
        type: 'object',
        required: ['period', 'totals', 'trend', 'urls'],
        properties: {
          period: {
            type: 'object',
            properties: {
              days: { type: 'integer', example: 30 },
              from: { type: 'string', format: 'date', example: '2026-11-06' },
              to: { type: 'string', format: 'date', example: '2026-12-05' },
            },
          },
          totals: {
            type: 'object',
            description: 'De por vida',
            properties: {
              urls: { type: 'integer', example: 12 },
              clicks: { type: 'integer', example: 340 },
              urlsWithoutClicks: { type: 'integer', example: 3 },
              avgClicksPerUrl: { type: 'number', example: 28.3 },
            },
          },
          trend: {
            type: 'object',
            properties: {
              clicks: { type: 'integer', description: 'Clicks del periodo actual', example: 120 },
              previousClicks: { type: 'integer', description: 'Clicks del periodo anterior', example: 90 },
              change: { type: 'integer', example: 30 },
              changePercent: { type: 'number', nullable: true, description: 'null si el periodo anterior no tuvo clicks', example: 33.3 },
              daily: {
                type: 'array',
                description: 'Exactamente `days` elementos, ordenados por fecha',
                items: {
                  type: 'object',
                  properties: { date: { type: 'string', format: 'date', example: '2026-11-06' }, clicks: { type: 'integer', example: 4 } },
                },
              },
            },
          },
          urls: {
            type: 'object',
            properties: {
              total: { type: 'integer', example: 12 },
              limit: { type: 'integer', example: 50 },
              offset: { type: 'integer', example: 0 },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    code: { type: 'string', example: 'aB3xK9z' },
                    url: { type: 'string', format: 'uri' },
                    shortUrl: { type: 'string', format: 'uri' },
                    createdAt: { type: 'string', format: 'date-time' },
                    totalClicks: { type: 'integer', example: 55 },
                    periodClicks: { type: 'integer', example: 20 },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
