import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openApiDocument } from '../src/modules/docs/openapi.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
type Operation = { responses?: Record<string, unknown>; security?: Record<string, unknown>[]; parameters?: { name: string; in: string }[] };

const operations = Object.entries(openApiDocument.paths).flatMap(([path, item]) =>
  METHODS.filter((m) => m in item).map((method) => ({ path, method, op: (item as Record<string, Operation>)[method]! })),
);

describe('documentación Swagger', () => {
  const app = createApp();

  it('GET /openapi.json devuelve la especificación OpenAPI 3', async () => {
    const res = await request(app).get('/openapi.json');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.body.openapi).toMatch(/^3\.0\./);
    expect(res.body.info.title).toBe('Snap API');
    expect(res.body).toEqual(JSON.parse(JSON.stringify(openApiDocument)));
  });

  it('GET /docs sirve Swagger UI (HTML) sin autenticación', async () => {
    const res = await request(app).get('/docs/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.text).toMatch(/swagger-ui/i);

    const bare = await request(app).get('/docs');
    expect([200, 301, 302]).toContain(bare.status);
  });

  it('los assets de Swagger UI se sirven', async () => {
    const res = await request(app).get('/docs/swagger-ui-bundle.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
  });

  it('documenta todos los endpoints de la API', () => {
    const documented = operations.map((o) => `${o.method.toUpperCase()} ${o.path}`).sort();
    expect(documented).toEqual(
      [
        'GET /health',
        'POST /auth/register',
        'POST /auth/login',
        'POST /urls',
        'GET /urls',
        'PATCH /urls/{code}',
        'DELETE /urls/{code}',
        'GET /{code}',
        'GET /dashboard',
      ].sort(),
    );
  });

  it('todas las referencias $ref apuntan a componentes existentes', () => {
    const refs = [...JSON.stringify(openApiDocument).matchAll(/"\$ref":"#\/components\/(\w+)\/(\w+)"/g)];
    expect(refs.length).toBeGreaterThan(0);
    const components = openApiDocument.components as Record<string, Record<string, unknown>>;
    for (const [, section, name] of refs) expect(components[section!]?.[name!], `$ref ${section}/${name}`).toBeDefined();
  });

  it('cada operación tiene respuestas, declara sus parámetros de ruta y usa esquemas de seguridad definidos', () => {
    for (const { path, method, op } of operations) {
      const label = `${method.toUpperCase()} ${path}`;
      expect(Object.keys(op.responses ?? {}).length, label).toBeGreaterThan(0);
      for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
        expect(op.parameters?.some((p) => p.in === 'path' && p.name === name), `${label} parámetro ${name}`).toBe(true);
      }
      for (const req of op.security ?? []) {
        for (const scheme of Object.keys(req)) expect(openApiDocument.components.securitySchemes).toHaveProperty(scheme);
      }
    }
  });

  it('las operaciones protegidas documentan 401 y las demás no exigen seguridad', () => {
    const protectedOps = operations.filter((o) => o.op.security?.length).map((o) => `${o.method.toUpperCase()} ${o.path}`).sort();
    expect(protectedOps).toEqual(['DELETE /urls/{code}', 'GET /dashboard', 'PATCH /urls/{code}', 'POST /urls'].sort());
    for (const { op } of operations.filter((o) => o.op.security?.length)) expect(op.responses).toHaveProperty('401');
  });

  // Evita que la documentación se desincronice: cada operación documentada debe existir de verdad.
  // Una ruta inexistente responde con el mensaje "Ruta no encontrada: ..." del manejador 404 global.
  it.each(operations.map((o) => [`${o.method.toUpperCase()} ${o.path}`, o.method, o.path] as const))(
    'la operación documentada %s existe en la aplicación',
    async (_label, method, path) => {
      const res = await request(app)[method](path.replace('{code}', 'ZZZZZZZ'));
      expect(res.body?.error?.message ?? '').not.toMatch(/^Ruta no encontrada/);
    },
  );

  it('/docs y /openapi.json no se confunden con códigos cortos', async () => {
    const res = await request(app).get('/ZZZZZZZ');
    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('Código no encontrado');
  });
});
