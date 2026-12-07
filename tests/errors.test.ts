import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { badRequest } from '../src/shared/errors.js';
import { errorHandler } from '../src/shared/error-handler.js';

function appWithBoom() {
  const app = express();
  app.get('/boom', async () => {
    throw new Error('secreto interno');
  });
  app.get('/health-after', (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

describe('manejo de errores', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('devuelve 404 JSON para rutas desconocidas', async () => {
    const res = await request(createApp()).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('devuelve 400 para JSON malformado', async () => {
    const res = await request(createApp())
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{malo');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_json');
  });

  it('respeta HttpError y oculta detalles de errores inesperados con 500', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = express();
    app.get('/bad', () => {
      throw badRequest('url requerida');
    });
    app.get('/boom', async () => {
      throw new Error('secreto interno');
    });
    app.use(errorHandler);

    const bad = await request(app).get('/bad');
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('url requerida');

    const boom = await request(app).get('/boom');
    expect(boom.status).toBe(500);
    expect(JSON.stringify(boom.body)).not.toContain('secreto');
  });

  it('en desarrollo incluye el mensaje del error en detail', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWithBoom()).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe('Error interno del servidor');
    expect(res.body.error.detail).toBe('secreto interno');
  });

  it('en producción no expone detail ni el mensaje interno', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWithBoom()).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.detail).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('secreto');
  });

  it('el servidor sigue respondiendo tras un error inesperado', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = appWithBoom();
    expect((await request(app).get('/boom')).status).toBe(500);
    expect((await request(app).get('/health-after')).status).toBe(200);
  });
});
