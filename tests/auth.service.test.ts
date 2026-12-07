import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/shared/db.js';
import { HttpError } from '../src/shared/errors.js';
import { createAuthRepository } from '../src/modules/auth/auth.repository.js';
import { createAuthService, TOKEN_TTL_SECONDS, type AuthService } from '../src/modules/auth/auth.service.js';

const SECRET = 'test-secret';

describe('servicio de autenticación', () => {
  let db: ReturnType<typeof openDatabase>;
  let service: AuthService;

  beforeEach(() => {
    db = openDatabase(':memory:');
    service = createAuthService(createAuthRepository(db), { jwtSecret: SECRET, bcryptRounds: 4 });
  });

  const failWith = async (p: Promise<unknown>, status: number) => {
    const err = await p.then(() => null, (e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(status);
  };

  describe('register', () => {
    it('registra un usuario y devuelve un JWT válido que expira en 24 horas', async () => {
      const { token, user } = await service.register('ana@example.com', 'password123', 'Ana');
      expect(user).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
      expect(user).not.toHaveProperty('passwordHash');

      const row = db.prepare('SELECT id, email, name, password_hash FROM users').get() as any;
      expect(row).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
      expect(row.password_hash).not.toBe('password123');
      expect(row.password_hash).toMatch(/^\$2[aby]\$/);

      const payload = jwt.verify(token, SECRET) as jwt.JwtPayload;
      expect(payload.sub).toBe(String(row.id));
      expect(payload.exp! - payload.iat!).toBe(TOKEN_TTL_SECONDS);
      expect(TOKEN_TTL_SECONDS).toBe(86400);
    });

    it('guarda el email normalizado a minúsculas', async () => {
      await service.register('  Ana@Example.COM ', 'password123', 'Ana');
      const row = db.prepare('SELECT email FROM users').get();
      expect(row).toEqual({ email: 'ana@example.com' });
    });

    it('falla con 409 si el email ya existe, también con distinta capitalización', async () => {
      await service.register('ana@example.com', 'password123', 'Ana');
      await failWith(service.register('ana@example.com', 'otropassword', 'Otra'), 409);
      await failWith(service.register('ANA@EXAMPLE.COM', 'otropassword', 'Otra'), 409);
      expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
    });

    it.each([
      ['email inválido', ['no-es-email', 'password123', 'Ana']],
      ['password corto', ['a@b.com', 'corto', 'Ana']],
      ['nombre vacío', ['a@b.com', 'password123', '  ']],
      ['campos no string', [42, 'password123', 'Ana']],
    ])('rechaza %s con 400', async (_n, [e, p, n]) => {
      await failWith(service.register(e, p, n), 400);
    });
  });

  describe('login', () => {
    beforeEach(async () => {
      await service.register('ana@example.com', 'password123', 'Ana');
    });

    it('con credenciales correctas devuelve un JWT del usuario', async () => {
      const { token } = await service.login('ana@example.com', 'password123');
      const payload = jwt.verify(token, SECRET) as jwt.JwtPayload;
      const row = db.prepare('SELECT id FROM users').get() as { id: number };
      expect(payload.sub).toBe(String(row.id));
      expect(payload.exp! - payload.iat!).toBe(86400);
    });

    it('con password incorrecto falla con 401', async () => {
      await failWith(service.login('ana@example.com', 'incorrecto!'), 401);
    });

    it('con email inexistente falla con 401 (mismo error que password incorrecto)', async () => {
      const a = await service.login('nadie@example.com', 'password123').catch((e) => e);
      const b = await service.login('ana@example.com', 'incorrecto!').catch((e) => e);
      expect(a.status).toBe(401);
      expect(a.message).toBe(b.message);
    });

    it('con el email en mayúsculas funciona', async () => {
      const { token } = await service.login('ANA@EXAMPLE.COM', 'password123');
      expect(jwt.verify(token, SECRET)).toBeTruthy();
    });
  });
});
