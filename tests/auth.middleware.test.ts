import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createRequireAuth } from '../src/modules/auth/auth.middleware.js';
import { createAuthRepository } from '../src/modules/auth/auth.repository.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { errorHandler } from '../src/shared/error-handler.js';
import { openDatabase } from '../src/shared/db.js';

const SECRET = 'test-secret';

describe('middleware requireAuth', () => {
  let app: express.Express;
  let db: ReturnType<typeof openDatabase>;
  let token: string;
  let userId: number;

  beforeEach(async () => {
    db = openDatabase(':memory:');
    const repo = createAuthRepository(db);
    const auth = await createAuthService(repo, { jwtSecret: SECRET, bcryptRounds: 4 }).register(
      'ana@example.com', 'password123', 'Ana',
    );
    token = auth.token;
    userId = auth.user.id;

    app = express();
    app.get('/private', createRequireAuth(repo, SECRET), (req, res) => {
      res.json({ user: req.user });
    });
    app.use(errorHandler);
  });

  const expect401 = (res: request.Response) => {
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
    expect(res.body).not.toHaveProperty('user');
  };

  it('con token válido pasa y adjunta el usuario a la request', async () => {
    const res = await request(app).get('/private').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: userId, email: 'ana@example.com', name: 'Ana' });
    expect(JSON.stringify(res.body)).not.toMatch(/hash|\$2[aby]\$/i);
  });

  it('acepta "bearer" en minúsculas', async () => {
    const res = await request(app).get('/private').set('Authorization', `bearer ${token}`);
    expect(res.status).toBe(200);
  });

  it('sin header Authorization devuelve 401', async () => {
    expect401(await request(app).get('/private'));
  });

  it.each([
    ['esquema distinto de Bearer', (t: string) => `Basic ${t}`],
    ['sin esquema', (t: string) => t],
    ['Bearer vacío', () => 'Bearer '],
  ])('con header con %s devuelve 401', async (_n, build) => {
    expect401(await request(app).get('/private').set('Authorization', build(token)));
  });

  it('con token malformado devuelve 401', async () => {
    expect401(await request(app).get('/private').set('Authorization', 'Bearer esto-no-es-un-jwt'));
    expect401(await request(app).get('/private').set('Authorization', `Bearer ${token.slice(0, -5)}xxxxx`));
  });

  it('con token expirado devuelve 401 indicando la expiración', async () => {
    const expired = jwt.sign({}, SECRET, { subject: String(userId), expiresIn: -10 });
    const res = await request(app).get('/private').set('Authorization', `Bearer ${expired}`);
    expect401(res);
    expect(res.body.error.message).toMatch(/expirado/);
  });

  it('con token firmado con otro secreto devuelve 401', async () => {
    const forged = jwt.sign({}, 'otro-secreto', { subject: String(userId), expiresIn: 60 });
    expect401(await request(app).get('/private').set('Authorization', `Bearer ${forged}`));
  });

  it('con token sin firma (alg none) devuelve 401', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: String(userId) })}.`;
    expect401(await request(app).get('/private').set('Authorization', `Bearer ${none}`));
  });

  it('con token válido de un usuario que ya no existe devuelve 401', async () => {
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    expect401(await request(app).get('/private').set('Authorization', `Bearer ${token}`));
  });
});
