import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { openDatabase } from '../src/shared/db.js';

const valid = { email: 'ana@example.com', password: 'password123', name: 'Ana' };

describe('API de autenticación', () => {
  let app: ReturnType<typeof createApp>;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    app = createApp(db);
  });

  describe('POST /auth/register', () => {
    it('201 con usuario y token, sin exponer el hash', async () => {
      const res = await request(app).post('/auth/register').send(valid);

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
      expect(typeof res.body.user.id).toBe('number');
      expect(res.body.user.createdAt).toBeTypeOf('string');
      expect(JSON.stringify(res.body)).not.toMatch(/password|hash|\$2[aby]\$/i);

      const payload = jwt.verify(res.body.token, config.jwtSecret) as jwt.JwtPayload;
      expect(payload.sub).toBe(String(res.body.user.id));
      expect(payload.exp! - payload.iat!).toBe(86400);
    });

    it('normaliza el email a minúsculas', async () => {
      const res = await request(app).post('/auth/register').send({ ...valid, email: 'Ana@Example.COM' });
      expect(res.status).toBe(201);
      expect(res.body.user.email).toBe('ana@example.com');
    });

    it('409 si el email ya está registrado (incluso con otras mayúsculas)', async () => {
      await request(app).post('/auth/register').send(valid);
      for (const email of ['ana@example.com', 'ANA@example.com']) {
        const res = await request(app).post('/auth/register').send({ ...valid, email });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('conflict');
      }
    });

    it.each([
      ['email inválido', { ...valid, email: 'no-es-email' }, /email/i],
      ['password demasiado corto', { ...valid, password: 'corto' }, /password/i],
      ['nombre vacío', { ...valid, name: '' }, /name/i],
      ['sin email', { password: 'password123', name: 'Ana' }, /email/i],
      ['password no string', { ...valid, password: 12345678 }, /password/i],
    ])('400 con %s', async (_n, body, msg) => {
      const res = await request(app).post('/auth/register').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('bad_request');
      expect(res.body.error.message).toMatch(msg);
      expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
    });

    it('400 sin body y con JSON malformado', async () => {
      expect((await request(app).post('/auth/register')).status).toBe(400);
      const res = await request(app).post('/auth/register').set('Content-Type', 'application/json').send('{malo');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_json');
    });
  });

  describe('POST /auth/login', () => {
    beforeEach(async () => {
      await request(app).post('/auth/register').send(valid);
    });

    it('200 con usuario y token', async () => {
      const res = await request(app).post('/auth/login').send({ email: valid.email, password: valid.password });
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
      expect(JSON.stringify(res.body)).not.toMatch(/hash|\$2[aby]\$/i);
      expect(jwt.verify(res.body.token, config.jwtSecret)).toBeTruthy();
    });

    it('funciona con el email en mayúsculas', async () => {
      const res = await request(app).post('/auth/login').send({ email: 'ANA@EXAMPLE.COM', password: valid.password });
      expect(res.status).toBe(200);
    });

    it('401 con password incorrecto y con email inexistente, con el mismo mensaje', async () => {
      const bad = await request(app).post('/auth/login').send({ email: valid.email, password: 'incorrecto!' });
      const unknown = await request(app).post('/auth/login').send({ email: 'nadie@example.com', password: valid.password });
      expect(bad.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(bad.body.error.code).toBe('unauthorized');
      expect(unknown.body).toEqual(bad.body);
      expect(bad.body).not.toHaveProperty('token');
    });

    it('400 si faltan campos', async () => {
      expect((await request(app).post('/auth/login').send({ email: valid.email })).status).toBe(400);
      expect((await request(app).post('/auth/login').send({})).status).toBe(400);
      expect((await request(app).post('/auth/login')).status).toBe(400);
    });
  });

  it('flujo completo: registrar y luego iniciar sesión da el mismo usuario', async () => {
    const reg = await request(app).post('/auth/register').send({ ...valid, email: 'bea@example.com' });
    const log = await request(app).post('/auth/login').send({ email: 'bea@example.com', password: valid.password });
    expect(log.body.user).toEqual(reg.body.user);
  });
});
