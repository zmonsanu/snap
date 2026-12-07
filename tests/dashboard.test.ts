import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/shared/db.js';
import { createUrlsRepository, initUrlsSchema } from '../src/modules/urls/urls.repository.js';

type App = ReturnType<typeof createApp>;
type Db = ReturnType<typeof openDatabase>;

// Fecha fija: con days=30 el periodo actual empieza el 2026-11-06 y el anterior el 2026-10-07 (UTC).
const NOW = '2026-12-05T12:00:00.000Z';

async function signUp(app: App, email: string) {
  const res = await request(app).post('/auth/register').send({ email, password: 'password123', name: 'Test' });
  return { auth: `Bearer ${res.body.token as string}`, id: res.body.user.id as number };
}

async function createUrl(app: App, auth: string, url: string): Promise<string> {
  const res = await request(app).post('/urls').set('Authorization', auth).send({ url });
  return res.body.code as string;
}

const getDashboard = (app: App, auth: string, query = '') =>
  request(app).get(`/dashboard${query}`).set('Authorization', auth);

describe('GET /dashboard', () => {
  let app: App;
  let db: Db;
  let clicks: (code: string, ...dates: string[]) => void;

  beforeEach(() => {
    // Solo se falsea Date: bcrypt, supertest y los timers reales siguen funcionando.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    db = openDatabase(':memory:');
    app = createApp(db);
    const repo = createUrlsRepository(db);
    clicks = (code, ...dates) => dates.forEach((d) => repo.recordClick(code, d));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('autenticación', () => {
    it('sin token devuelve 401', async () => {
      const res = await request(app).get('/dashboard');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('unauthorized');
      expect(res.body).not.toHaveProperty('totals');
    });

    it('con token inválido devuelve 401', async () => {
      expect((await getDashboard(app, 'Bearer basura')).status).toBe(401);
      expect((await getDashboard(app, 'Basic abc')).status).toBe(401);
    });
  });

  describe('usuario sin URLs', () => {
    it('devuelve todo a cero con la serie diaria completa', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const res = await getDashboard(app, ana.auth);

      expect(res.status).toBe(200);
      expect(res.body.period).toEqual({ days: 30, from: '2026-11-06', to: '2026-12-05' });
      expect(res.body.totals).toEqual({ urls: 0, clicks: 0, urlsWithoutClicks: 0, avgClicksPerUrl: 0 });
      expect(res.body.trend).toMatchObject({ clicks: 0, previousClicks: 0, change: 0, changePercent: null });
      expect(res.body.trend.daily).toHaveLength(30);
      expect(res.body.trend.daily.every((d: { clicks: number }) => d.clicks === 0)).toBe(true);
      expect(res.body.urls).toEqual({ total: 0, limit: 50, offset: 0, items: [] });
    });
  });

  describe('usuario con URLs y clicks', () => {
    it('calcula totales, tendencia, serie diaria y rendimiento por URL', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const bob = await signUp(app, 'bob@example.com');
      const a = await createUrl(app, ana.auth, 'https://a.com');
      const b = await createUrl(app, ana.auth, 'https://b.com');
      const other = await createUrl(app, bob.auth, 'https://otro.com');

      clicks(a,
        '2026-12-05T10:00:00.000Z', '2026-12-05T01:00:00.000Z', // actual (hoy)
        '2026-11-06T00:00:00.000Z',                              // actual: primer instante del periodo
        '2026-11-05T23:59:59.999Z',                              // anterior: último instante
        '2026-10-07T00:00:00.000Z',                              // anterior: primer instante
        '2026-10-06T23:59:59.999Z', '2026-06-01T00:00:00.000Z',  // fuera de ambos periodos
      );
      clicks(other, ...Array(5).fill('2026-12-05T09:00:00.000Z')); // de otro usuario: no cuenta

      const res = await getDashboard(app, ana.auth);
      expect(res.status).toBe(200);

      expect(res.body.totals).toEqual({ urls: 2, clicks: 7, urlsWithoutClicks: 1, avgClicksPerUrl: 3.5 });
      expect(res.body.trend).toMatchObject({ clicks: 3, previousClicks: 2, change: 1, changePercent: 50 });

      const daily = res.body.trend.daily as { date: string; clicks: number }[];
      expect(daily).toHaveLength(30);
      expect(daily[0]).toEqual({ date: '2026-11-06', clicks: 1 });
      expect(daily[29]).toEqual({ date: '2026-12-05', clicks: 2 });
      expect(daily.slice(1, 29).every((d) => d.clicks === 0)).toBe(true);
      expect(daily.reduce((n, d) => n + d.clicks, 0)).toBe(res.body.trend.clicks);
      expect(daily.map((d) => d.date)).toEqual([...daily.map((d) => d.date)].sort());

      // La más reciente primero: b (sin clicks), luego a.
      const items = res.body.urls.items;
      expect(res.body.urls.total).toBe(2);
      expect(items.map((u: { code: string }) => u.code)).toEqual([b, a]);
      expect(items[0]).toMatchObject({ url: 'https://b.com/', totalClicks: 0, periodClicks: 0 });
      expect(items[1]).toMatchObject({ url: 'https://a.com/', totalClicks: 7, periodClicks: 3 });
      expect(items[1].shortUrl).toMatch(new RegExp(`/${a}$`));
    });

    it('el parámetro days cambia la ventana (7 días)', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const a = await createUrl(app, ana.auth, 'https://a.com');
      clicks(a, '2026-12-05T10:00:00.000Z', '2026-12-01T10:00:00.000Z', '2026-11-28T10:00:00.000Z', '2026-11-20T10:00:00.000Z');

      const res = await getDashboard(app, ana.auth, '?days=7');
      expect(res.body.period).toEqual({ days: 7, from: '2026-11-29', to: '2026-12-05' });
      expect(res.body.trend.daily).toHaveLength(7);
      expect(res.body.trend).toMatchObject({ clicks: 2, previousClicks: 1, change: 1, changePercent: 100 });
    });

    it('con periodo anterior sin clicks, changePercent es null (sin dividir entre cero)', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const a = await createUrl(app, ana.auth, 'https://a.com');
      clicks(a, '2026-12-05T10:00:00.000Z');
      const res = await getDashboard(app, ana.auth);
      expect(res.body.trend).toMatchObject({ clicks: 1, previousClicks: 0, change: 1, changePercent: null });
    });

    it('los clicks reales del redirect aparecen en el dashboard (HEAD y 404 no cuentan)', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const a = await createUrl(app, ana.auth, 'https://a.com');
      await request(app).get(`/${a}`);
      await request(app).get(`/${a}`);
      await request(app).head(`/${a}`);
      await request(app).get('/ZZZZZZZ');

      const res = await getDashboard(app, ana.auth);
      expect(res.body.totals).toMatchObject({ clicks: 2, urlsWithoutClicks: 0 });
      expect(res.body.trend.clicks).toBe(2);
      expect(res.body.trend.daily[29]).toEqual({ date: '2026-12-05', clicks: 2 });
    });

    it('borrar una URL elimina sus clicks del dashboard', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const a = await createUrl(app, ana.auth, 'https://a.com');
      clicks(a, '2026-12-05T10:00:00.000Z');
      await request(app).delete(`/urls/${a}`).set('Authorization', ana.auth);

      const res = await getDashboard(app, ana.auth);
      expect(res.body.totals).toEqual({ urls: 0, clicks: 0, urlsWithoutClicks: 0, avgClicksPerUrl: 0 });
      expect(res.body.trend.clicks).toBe(0);
      expect(db.prepare('SELECT COUNT(*) AS n FROM clicks').get()).toEqual({ n: 0 });
    });

    it('cada usuario solo ve lo suyo', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const bob = await signUp(app, 'bob@example.com');
      clicks(await createUrl(app, ana.auth, 'https://a.com'), '2026-12-05T10:00:00.000Z');

      const res = await getDashboard(app, bob.auth);
      expect(res.body.totals).toMatchObject({ urls: 0, clicks: 0 });
      expect(res.body.urls.items).toEqual([]);
    });
  });

  describe('paginación y validación de parámetros', () => {
    it('pagina las URLs con limit y offset', async () => {
      const ana = await signUp(app, 'ana@example.com');
      const codes: string[] = [];
      for (const host of ['uno', 'dos', 'tres']) codes.push(await createUrl(app, ana.auth, `https://${host}.com`));
      const newestFirst = [...codes].reverse();

      const page1 = await getDashboard(app, ana.auth, '?limit=2');
      expect(page1.body.urls).toMatchObject({ total: 3, limit: 2, offset: 0 });
      expect(page1.body.urls.items.map((u: { code: string }) => u.code)).toEqual(newestFirst.slice(0, 2));

      const page2 = await getDashboard(app, ana.auth, '?limit=2&offset=2');
      expect(page2.body.urls.items.map((u: { code: string }) => u.code)).toEqual(newestFirst.slice(2));
      expect((await getDashboard(app, ana.auth, '?offset=99')).body.urls.items).toEqual([]);
    });

    it.each(['days=15', 'days=abc', 'days=', 'days=7.5', 'days=-7', 'limit=0', 'limit=101', 'limit=x', 'offset=-1', 'days=7&days=30'])(
      'rechaza ?%s con 400',
      async (query) => {
        const ana = await signUp(app, 'ana@example.com');
        const res = await getDashboard(app, ana.auth, `?${query}`);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('bad_request');
      },
    );
  });
});

describe('contador de clicks y migración', () => {
  it('click_count se mantiene igual al número de filas de clicks', () => {
    const db = openDatabase(':memory:');
    initUrlsSchema(db);
    db.prepare("INSERT INTO users (email, password_hash, name) VALUES ('a@x.com', 'h', 'A')").run();
    db.prepare("INSERT INTO urls (code, url, user_id) VALUES ('AAAAAAA', 'https://a.com', 1)").run();
    const repo = createUrlsRepository(db);
    repo.recordClick('AAAAAAA');
    repo.recordClick('AAAAAAA');

    expect(db.prepare('SELECT click_count FROM urls').get()).toEqual({ click_count: 2 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM clicks').get()).toEqual({ n: 2 });
  });

  it('un click sobre un código inexistente falla y no deja nada a medias', () => {
    const db = openDatabase(':memory:');
    initUrlsSchema(db);
    expect(() => createUrlsRepository(db).recordClick('NOEXIST')).toThrow();
    expect(db.prepare('SELECT COUNT(*) AS n FROM clicks').get()).toEqual({ n: 0 });
  });

  it('la migración añade click_count y lo rellena con los clicks existentes', () => {
    const db = openDatabase(':memory:');
    db.exec(`
      CREATE TABLE urls (code TEXT PRIMARY KEY, url TEXT NOT NULL, user_id INTEGER, created_at TEXT NOT NULL DEFAULT 'x') STRICT;
      CREATE TABLE clicks (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL REFERENCES urls (code) ON DELETE CASCADE,
                           clicked_at TEXT NOT NULL DEFAULT 'x') STRICT;
      INSERT INTO urls (code, url) VALUES ('OLDCODE', 'https://viejo.com');
      INSERT INTO clicks (code) VALUES ('OLDCODE'), ('OLDCODE'), ('OLDCODE');
    `);
    initUrlsSchema(db);
    initUrlsSchema(db); // idempotente
    expect(db.prepare('SELECT click_count FROM urls').get()).toEqual({ click_count: 3 });
  });

  it('crea los índices del dashboard y elimina el antiguo idx_urls_user_id', () => {
    const db = openDatabase(':memory:');
    initUrlsSchema(db);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]).map((i) => i.name);
    expect(names).toContain('idx_clicks_code_time');
    expect(names).toContain('idx_urls_user_created');
    expect(names).not.toContain('idx_urls_user_id');
  });
});
