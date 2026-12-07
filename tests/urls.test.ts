import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/shared/db.js';
import { createUrlsRepository, initUrlsSchema } from '../src/modules/urls/urls.repository.js';
import { openApiDocument } from '../src/modules/docs/openapi.js';
import { ALIAS_PATTERN, CODE_PATTERN, RESERVED_ALIASES, createUrlsService, generateCode, parseAlias } from '../src/modules/urls/urls.service.js';

type App = ReturnType<typeof createApp>;

/** Registra un usuario y devuelve su cabecera Authorization e id. */
async function signUp(app: App, email: string) {
  const res = await request(app).post('/auth/register').send({ email, password: 'password123', name: 'Test' });
  return { auth: `Bearer ${res.body.token as string}`, id: res.body.user.id as number };
}

const createUrl = (app: App, auth: string, url: string) =>
  request(app).post('/urls').set('Authorization', auth).send({ url });

describe('generateCode', () => {
  it('genera códigos base62 de 7 caracteres, distintos entre llamadas', () => {
    const codes = new Set(Array.from({ length: 50 }, generateCode));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(CODE_PATTERN);
  });
});

describe('servicio de URLs', () => {
  function setup() {
    const db = openDatabase(':memory:');
    initUrlsSchema(db);
    const insertUser = db.prepare("INSERT INTO users (email, password_hash, name) VALUES (?, 'h', 'U')");
    const ana = Number(insertUser.run('ana@x.com').lastInsertRowid);
    const bob = Number(insertUser.run('bob@x.com').lastInsertRowid);
    return { db, ana, bob, repo: createUrlsRepository(db) };
  }

  it('reintenta si el código colisiona', () => {
    const { repo, ana } = setup();
    const seq = ['AAAAAAA', 'AAAAAAA', 'BBBBBBB'];
    const service = createUrlsService(repo, () => seq.shift()!);
    expect(service.shorten('https://a.com', ana).code).toBe('AAAAAAA');
    expect(service.shorten('https://b.com', ana).code).toBe('BBBBBBB');
  });

  it('update: cambia el destino de la propia, 403 si es ajena, 404 si no existe', () => {
    const { repo, ana, bob } = setup();
    const service = createUrlsService(repo);
    const { code } = service.shorten('https://a.com', ana);

    expect(() => service.update(code, 'https://b.com', bob)).toThrowError(expect.objectContaining({ status: 403 }));
    expect(service.update(code, 'https://b.com', ana)).toMatchObject({ code, url: 'https://b.com/' });
    expect(repo.findByCode(code)?.url).toBe('https://b.com/');
    expect(() => service.update('ZZZZZZZ', 'https://b.com', ana)).toThrowError(expect.objectContaining({ status: 404 }));
    expect(() => service.update(code, 'no-url', ana)).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it('remove: borra la propia, 403 si es ajena, 404 si no existe', () => {
    const { repo, ana, bob } = setup();
    const service = createUrlsService(repo);
    const { code } = service.shorten('https://a.com', ana);

    expect(() => service.remove(code, bob)).toThrowError(expect.objectContaining({ status: 403 }));
    expect(repo.findByCode(code)).toBeDefined();
    service.remove(code, ana);
    expect(repo.findByCode(code)).toBeUndefined();
    expect(() => service.remove(code, ana)).toThrowError(expect.objectContaining({ status: 404 }));
    expect(() => service.remove('x', ana)).toThrowError(expect.objectContaining({ status: 404 }));
  });

  it('shorten con alias: lo usa, 409 si existe, y un alias no consume el generador', () => {
    const { repo, ana, bob } = setup();
    const next = vi.fn(() => 'AAAAAAA');
    const service = createUrlsService(repo, next);
    expect(service.shorten('https://a.com', ana, 'mi-alias').code).toBe('mi-alias');
    expect(next).not.toHaveBeenCalled();
    expect(() => service.shorten('https://b.com', bob, 'mi-alias')).toThrowError(expect.objectContaining({ status: 409 }));
    expect(service.shorten('https://c.com', ana).code).toBe('AAAAAAA');
  });
});

describe('alias personalizados: reglas', () => {
  it('parseAlias: sin alias (undefined, null, vacío) → undefined; válidos se devuelven recortados', () => {
    for (const v of [undefined, null, '', '   ']) expect(parseAlias(v)).toBeUndefined();
    for (const v of ['abc', 'Mi-Enlace_1', 'a'.repeat(32), '  hola  ']) expect(parseAlias(v)).toBe(v.trim());
  });

  const invalidAliases: [string, unknown][] = [
    ['muy corto', 'ab'], ['muy largo', 'a'.repeat(33)], ['espacios', 'mi enlace'], ['barra', 'a/b'],
    ['punto', 'a.b'], ['acento', 'canción'], ['markup', '<b>hola</b>'], ['no string', 42],
    ...RESERVED_ALIASES.map((r): [string, unknown] => [`reservado "${r}"`, r]),
    ['reservado en mayúsculas', 'DASHBOARD'],
  ];
  it.each(invalidAliases)('parseAlias rechaza %s con 400', (_n, alias) => {
    expect(() => parseAlias(alias)).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it('los códigos generados siempre encajan en ALIAS_PATTERN (se pueden buscar, modificar y borrar)', () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(ALIAS_PATTERN);
  });

  it('las palabras reservadas cubren el primer segmento de todas las rutas de la API y de public/', () => {
    const first = Object.keys(openApiDocument.paths).map((p) => p.split('/')[1]!).filter((s) => s && !s.startsWith('{') && !s.includes('.'));
    for (const segment of new Set(first)) expect(RESERVED_ALIASES, segment).toContain(segment);
    for (const dir of ['css', 'js']) expect(RESERVED_ALIASES).toContain(dir);
  });
});

describe('migración del esquema', () => {
  it('añade user_id a una tabla urls antigua sin perder datos', () => {
    const db = openDatabase(':memory:');
    db.exec("CREATE TABLE urls (code TEXT PRIMARY KEY, url TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT 'x') STRICT");
    db.prepare("INSERT INTO urls (code, url) VALUES ('OLDCODE', 'https://viejo.com')").run();
    initUrlsSchema(db);
    initUrlsSchema(db); // idempotente
    expect(createUrlsRepository(db).findByCode('OLDCODE')).toMatchObject({ url: 'https://viejo.com', userId: null });
  });
});

describe('API de URLs', () => {
  let app: App;
  let db: ReturnType<typeof openDatabase>;
  let ana: { auth: string; id: number };
  let bob: { auth: string; id: number };

  beforeEach(async () => {
    db = openDatabase(':memory:');
    app = createApp(db);
    ana = await signUp(app, 'ana@example.com');
    bob = await signUp(app, 'bob@example.com');
  });

  describe('POST /urls (protegido)', () => {
    it('crea un código corto y lo asocia al usuario autenticado', async () => {
      const res = await createUrl(app, ana.auth, 'https://example.com/una/ruta/larga?x=1');
      expect(res.status).toBe(201);
      expect(res.body.code).toMatch(CODE_PATTERN);
      expect(res.body.url).toBe('https://example.com/una/ruta/larga?x=1');
      expect(res.body.shortUrl).toMatch(new RegExp(`/${res.body.code}$`));
      expect(res.body.userId).toBe(ana.id);

      const row = db.prepare('SELECT user_id FROM urls WHERE code = ?').get(res.body.code);
      expect(row).toEqual({ user_id: ana.id });
    });

    it('sin token devuelve 401 y no crea nada', async () => {
      const res = await request(app).post('/urls').send({ url: 'https://example.com' });
      expect(res.status).toBe(401);
      expect(db.prepare('SELECT COUNT(*) AS n FROM urls').get()).toEqual({ n: 0 });
    });

    it('con token inválido devuelve 401', async () => {
      const res = await createUrl(app, 'Bearer basura', 'https://example.com');
      expect(res.status).toBe(401);
    });

    it.each([
      ['sin url', {}],
      ['no string', { url: 42 }],
      ['vacía', { url: '  ' }],
      ['no es URL', { url: 'no-es-url' }],
      ['protocolo no http', { url: 'javascript:alert(1)' }],
      ['demasiado larga', { url: 'https://a.com/' + 'x'.repeat(2100) }],
    ])('rechaza %s con 400', async (_n, body) => {
      const res = await request(app).post('/urls').set('Authorization', ana.auth).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('bad_request');
    });

    it('sin body devuelve 400', async () => {
      const res = await request(app).post('/urls').set('Authorization', ana.auth);
      expect(res.status).toBe(400);
    });
  });

  describe('alias personalizado en POST /urls', () => {
    const withAlias = (auth: string, url: string, alias: unknown) =>
      request(app).post('/urls').set('Authorization', auth).send({ url, alias });

    it('usa el alias como código, redirige por él y lo asocia al usuario', async () => {
      const res = await withAlias(ana.auth, 'https://example.com/destino', 'mi-enlace');
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ code: 'mi-enlace', userId: ana.id });
      expect(res.body.shortUrl).toMatch(/\/mi-enlace$/);

      const redirect = await request(app).get('/mi-enlace');
      expect(redirect.status).toBe(302);
      expect(redirect.headers.location).toBe('https://example.com/destino');
      expect(db.prepare('SELECT click_count FROM urls WHERE code = ?').get('mi-enlace')).toEqual({ click_count: 1 });
    });

    it('alias vacío o ausente genera un código aleatorio', async () => {
      for (const alias of ['', '   ', null, undefined]) {
        const res = await withAlias(ana.auth, 'https://example.com', alias);
        expect(res.status).toBe(201);
        expect(res.body.code).toMatch(CODE_PATTERN);
      }
    });

    it('alias duplicado devuelve 409 (de cualquier usuario) y no pisa la URL original', async () => {
      await withAlias(ana.auth, 'https://ana.com', 'compartido');
      for (const auth of [ana.auth, bob.auth]) {
        const res = await withAlias(auth, 'https://otra.com', 'compartido');
        expect(res.status).toBe(409);
        expect(res.body.error).toMatchObject({ code: 'conflict', message: 'Ese alias ya está en uso' });
      }
      expect((await request(app).get('/compartido')).headers.location).toBe('https://ana.com/');
    });

    it('distingue mayúsculas de minúsculas', async () => {
      expect((await withAlias(ana.auth, 'https://a.com', 'Hola')).status).toBe(201);
      expect((await withAlias(ana.auth, 'https://b.com', 'hola')).status).toBe(201);
      expect((await request(app).get('/Hola')).headers.location).toBe('https://a.com/');
      expect((await request(app).get('/hola')).headers.location).toBe('https://b.com/');
    });

    it.each(['ab', 'con espacios', 'a/b', '<script>', 'dashboard', 'Docs', 'urls', 'health', 'auth', 'css', 'js'])(
      'rechaza el alias %j con 400 y no crea nada',
      async (alias) => {
        const res = await withAlias(ana.auth, 'https://a.com', alias);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('bad_request');
        expect(db.prepare('SELECT COUNT(*) AS n FROM urls').get()).toEqual({ n: 0 });
      },
    );

    it('rechaza un alias que no es cadena con 400', async () => {
      expect((await withAlias(ana.auth, 'https://a.com', 12345)).status).toBe(400);
      expect((await withAlias(ana.auth, 'https://a.com', ['x'])).status).toBe(400);
    });

    it('con URL inválida y alias válido sigue siendo 400', async () => {
      expect((await withAlias(ana.auth, 'no-es-url', 'valido')).status).toBe(400);
      expect(db.prepare('SELECT COUNT(*) AS n FROM urls').get()).toEqual({ n: 0 });
    });

    it('sin token sigue siendo 401', async () => {
      const res = await request(app).post('/urls').send({ url: 'https://a.com', alias: 'abc' });
      expect(res.status).toBe(401);
    });

    it('un alias se puede modificar (PATCH) y borrar (DELETE) por su propietario, y no por otros', async () => {
      await withAlias(ana.auth, 'https://viejo.com', 'mi-alias');
      expect((await request(app).patch('/urls/mi-alias').set('Authorization', bob.auth).send({ url: 'https://x.com' })).status).toBe(403);
      const patched = await request(app).patch('/urls/mi-alias').set('Authorization', ana.auth).send({ url: 'https://nuevo.com' });
      expect(patched.status).toBe(200);
      expect(patched.body).toMatchObject({ code: 'mi-alias', url: 'https://nuevo.com/' });
      expect((await request(app).delete('/urls/mi-alias').set('Authorization', bob.auth)).status).toBe(403);
      expect((await request(app).delete('/urls/mi-alias').set('Authorization', ana.auth)).status).toBe(204);
      expect((await request(app).get('/mi-alias')).status).toBe(404);
    });

    it('las rutas reservadas siguen funcionando aunque se intente crear un alias igual', async () => {
      await withAlias(ana.auth, 'https://a.com', 'health');
      expect((await request(app).get('/health')).status).toBe(200);
    });
  });

  describe('PATCH /urls/:code (protegido)', () => {
    it('el propietario cambia el destino y el código se mantiene', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://viejo.com');
      const res = await request(app).patch(`/urls/${body.code}`).set('Authorization', ana.auth).send({ url: 'https://nuevo.com/ruta' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ code: body.code, url: 'https://nuevo.com/ruta', userId: ana.id, createdAt: body.createdAt });
      const redirect = await request(app).get(`/${body.code}`);
      expect(redirect.status).toBe(302);
      expect(redirect.headers.location).toBe('https://nuevo.com/ruta');
    });

    it('otro usuario recibe 403 y la URL no cambia', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://viejo.com');
      const res = await request(app).patch(`/urls/${body.code}`).set('Authorization', bob.auth).send({ url: 'https://malicioso.com' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect((await request(app).get(`/${body.code}`)).headers.location).toBe('https://viejo.com/');
    });

    it('sin token o con token inválido devuelve 401 y no cambia nada', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://viejo.com');
      expect((await request(app).patch(`/urls/${body.code}`).send({ url: 'https://nuevo.com' })).status).toBe(401);
      const bad = await request(app).patch(`/urls/${body.code}`).set('Authorization', 'Bearer basura').send({ url: 'https://nuevo.com' });
      expect(bad.status).toBe(401);
      expect((await request(app).get(`/${body.code}`)).headers.location).toBe('https://viejo.com/');
    });

    it('código inexistente o malformado devuelve 404', async () => {
      const send = (code: string) => request(app).patch(`/urls/${code}`).set('Authorization', ana.auth).send({ url: 'https://a.com' });
      expect((await send('ZZZZZZZ')).status).toBe(404);
      expect((await send('corto')).status).toBe(404);
    });

    it.each([
      ['sin url', {}],
      ['no string', { url: 42 }],
      ['no es URL', { url: 'no-es-url' }],
      ['protocolo no http', { url: 'javascript:alert(1)' }],
      ['demasiado larga', { url: 'https://a.com/' + 'x'.repeat(2100) }],
    ])('rechaza %s con 400 sin modificar la URL', async (_n, payload) => {
      const { body } = await createUrl(app, ana.auth, 'https://viejo.com');
      const res = await request(app).patch(`/urls/${body.code}`).set('Authorization', ana.auth).send(payload);
      expect(res.status).toBe(400);
      expect((await request(app).get(`/${body.code}`)).headers.location).toBe('https://viejo.com/');
    });

    it('una URL antigua sin propietario no se puede modificar (403)', async () => {
      db.prepare('DROP TABLE urls').run();
      db.exec("CREATE TABLE urls (code TEXT PRIMARY KEY, url TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT 'x') STRICT");
      db.prepare("INSERT INTO urls (code, url) VALUES ('OLDCODE', 'https://viejo.com')").run();
      initUrlsSchema(db);
      const res = await request(app).patch('/urls/OLDCODE').set('Authorization', ana.auth).send({ url: 'https://nuevo.com' });
      expect(res.status).toBe(403);
    });
  });

  describe('DELETE /urls/:code (protegido)', () => {
    it('el propietario borra su URL (204) y el código deja de redirigir', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://example.com');
      const res = await request(app).delete(`/urls/${body.code}`).set('Authorization', ana.auth);
      expect(res.status).toBe(204);
      expect((await request(app).get(`/${body.code}`)).status).toBe(404);
      expect((await request(app).get('/urls')).body).toEqual({ urls: [] });
    });

    it('otro usuario recibe 403 y la URL sigue existiendo', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://example.com');
      const res = await request(app).delete(`/urls/${body.code}`).set('Authorization', bob.auth);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect((await request(app).get(`/${body.code}`)).status).toBe(302);
    });

    it('sin token devuelve 401 (antes de comprobar nada más)', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://example.com');
      expect((await request(app).delete(`/urls/${body.code}`)).status).toBe(401);
      expect((await request(app).delete('/urls/ZZZZZZZ')).status).toBe(401);
      expect((await request(app).get(`/${body.code}`)).status).toBe(302);
    });

    it('código inexistente o malformado devuelve 404', async () => {
      expect((await request(app).delete('/urls/ZZZZZZZ').set('Authorization', ana.auth)).status).toBe(404);
      expect((await request(app).delete('/urls/corto').set('Authorization', ana.auth)).status).toBe(404);
    });

    it('una URL antigua sin propietario no se puede borrar (403)', async () => {
      db.prepare('DROP TABLE urls').run();
      db.exec("CREATE TABLE urls (code TEXT PRIMARY KEY, url TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT 'x') STRICT");
      db.prepare("INSERT INTO urls (code, url) VALUES ('OLDCODE', 'https://viejo.com')").run();
      initUrlsSchema(db);
      const res = await request(app).delete('/urls/OLDCODE').set('Authorization', ana.auth);
      expect(res.status).toBe(403);
    });
  });

  describe('rutas públicas', () => {
    it('GET /:code redirige 302 sin autenticación', async () => {
      const created = await createUrl(app, ana.auth, 'https://example.com/destino');
      const res = await request(app).get(`/${created.body.code}`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://example.com/destino');
    });

    it('GET /:code registra un click; HEAD y los 404 no', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://example.com');
      const count = () => db.prepare('SELECT COUNT(*) AS n FROM clicks').get();

      await request(app).get(`/${body.code}`);
      expect(count()).toEqual({ n: 1 });
      await request(app).head(`/${body.code}`);
      await request(app).get('/ZZZZZZZ');
      expect(count()).toEqual({ n: 1 });
      expect(db.prepare('SELECT click_count FROM urls WHERE code = ?').get(body.code)).toEqual({ click_count: 1 });
    });

    it('si falla el registro del click, la redirección sigue funcionando', async () => {
      const { body } = await createUrl(app, ana.auth, 'https://example.com/destino');
      db.exec('DROP TABLE clicks');
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const res = await request(app).get(`/${body.code}`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://example.com/destino');
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it('GET /:code desconocido o malformado devuelve 404', async () => {
      expect((await request(app).get('/ZZZZZZZ')).status).toBe(404);
      expect((await request(app).get('/corto')).status).toBe(404);
    });

    it('GET /urls lista todas las URLs sin autenticación, la más reciente primero', async () => {
      expect((await request(app).get('/urls')).body).toEqual({ urls: [] });
      await createUrl(app, ana.auth, 'https://uno.com');
      await createUrl(app, bob.auth, 'https://dos.com');
      const res = await request(app).get('/urls');
      expect(res.status).toBe(200);
      expect(res.body.urls.map((u: { url: string }) => u.url)).toEqual(['https://dos.com/', 'https://uno.com/']);
      expect(res.body.urls.map((u: { userId: number }) => u.userId)).toEqual([bob.id, ana.id]);
      expect(res.body.urls[0]).toHaveProperty('createdAt');
    });

    it('/health sigue funcionando', async () => {
      expect((await request(app).get('/health')).status).toBe(200);
    });
  });

  it('borrar un usuario borra sus URLs (ON DELETE CASCADE)', async () => {
    await createUrl(app, ana.auth, 'https://example.com');
    db.prepare('DELETE FROM users WHERE id = ?').run(ana.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM urls').get()).toEqual({ n: 0 });
  });
});
