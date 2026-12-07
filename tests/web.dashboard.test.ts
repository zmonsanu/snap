// @vitest-environment jsdom
/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { start } from '../public/js/app.js';
import { formatNumber, formatPercent, safeHref } from '../public/js/format.js';
import { getSession, saveSession, takeFlash } from '../public/js/session.js';
import { validateNewUrl } from '../public/js/views/dashboard.js';
import {
  $, $$, apiCreateUrl, apiRegister, apiVisit, env, loginAs, realFetch, submit, type, useWebEnv, waitFor,
} from './helpers/web.js';

useWebEnv();

let counter = 0;
const uniqueEmail = () => `user${++counter}@example.com`;

let stop: () => void = () => {};
afterEach(() => stop());

/** Arranca la aplicación con una sesión real y espera a que el dashboard cargue. */
async function openDashboard(name = 'Ana') {
  const session = await loginAs(uniqueEmail(), name);
  stop = start();
  await waitFor(() => $('#stat-urls'), 'dashboard cargado');
  return session;
}
const rows = () => $$('tbody tr');
const cell = (row: HTMLElement, i: number) => row.querySelectorAll('td')[i]!;
const codes = () => rows().map((r) => r.dataset.code);
const formAlert = () => $('.create-form .alert.error');
const formSuccess = () => $('.create-form .alert.success');

describe('dashboard: acceso', () => {
  it('sin token redirige a login y no pide nada a la API', () => {
    stop = start();
    expect(location.hash).toBe('#/login');
    expect($('h1').textContent).toBe('Iniciar sesión');
    expect(env.fetchCalls).toEqual([]);
  });

  it('con un token inválido guardado: la API responde 401 → vuelve a login con aviso y sin sesión', async () => {
    saveSession({ token: 'token-basura', user: { id: 1, email: 'a@b.com', name: 'Ana', createdAt: 'x' } });
    stop = start();
    await waitFor(() => location.hash === '#/login' && $('h1')?.textContent === 'Iniciar sesión', 'redirección a login');
    expect(getSession()).toBeNull();
    expect($('.alert.info').textContent).toMatch(/sesión ha caducado/);
  });

  it('con sesión válida muestra el dashboard con el nombre del usuario', async () => {
    await openDashboard('Lucía');
    expect(location.hash).toBe('#/dashboard');
    expect($('h1').textContent).toBe('Mis URLs');
    expect($('.lead').textContent).toBe('Hola, Lucía.');
    expect(env.fetchCalls).toContain('GET /dashboard?days=30&limit=10&offset=0');
  });
});

describe('dashboard: usuario sin URLs', () => {
  it('muestra todo a cero y un mensaje para empezar', async () => {
    await openDashboard();
    expect($('#stat-urls').textContent).toBe('0');
    expect($('#stat-clicks').textContent).toBe('0');
    expect($('#stat-unused').textContent).toBe('0');
    expect($('#stat-avg').textContent).toBe('0');
    expect($('#stat-trend').textContent).toBe('0');
    expect($('.empty').textContent).toMatch(/Aún no tienes ninguna URL/);
    expect($('table')).toBeNull();
  });
});

describe('dashboard: URLs y estadísticas', () => {
  it('lista solo las URLs del usuario, la más reciente primero, con sus clicks y las estadísticas', async () => {
    const other = await apiRegister(uniqueEmail(), 'Otro');
    const otherUrl = await apiCreateUrl(other.token, 'https://de-otro.com');
    await apiVisit(otherUrl.code);

    const session = await loginAs(uniqueEmail(), 'Ana');
    const first = await apiCreateUrl(session.token, 'https://primera.com/ruta');
    const second = await apiCreateUrl(session.token, 'https://segunda.com');
    for (let i = 0; i < 3; i++) await apiVisit(first.code);

    stop = start();
    await waitFor(() => $('#stat-urls'));

    expect(codes()).toEqual([second.code, first.code]);
    expect(codes()).not.toContain(otherUrl.code);

    const [rowSecond, rowFirst] = rows() as [HTMLElement, HTMLElement];
    expect(cell(rowFirst, 0).querySelector('a')!.getAttribute('href')).toBe(first.shortUrl);
    expect(cell(rowFirst, 0).textContent).toBe(`/${first.code}`);
    expect(cell(rowFirst, 1).querySelector('a')!.getAttribute('href')).toBe('https://primera.com/ruta');
    expect(cell(rowFirst, 3).textContent).toBe('3');
    expect(cell(rowFirst, 4).textContent).toBe('3');
    expect(cell(rowSecond, 3).textContent).toBe('0');

    expect($('#stat-urls').textContent).toBe('2');
    expect($('#stat-clicks').textContent).toBe('3');
    expect($('#stat-unused').textContent).toBe('1');
    expect($('#stat-avg').textContent).toBe('1,5');
    expect($('#stat-trend').textContent).toBe('3');
    expect($('#stat-delta').textContent).toMatch(/\+3/);
    expect($('#stat-delta').textContent).toMatch(/sin datos del periodo anterior/);
    expect($('#stat-delta').className).toContain('up');
    expect($('#range').textContent).toBe('Mostrando 1–2 de 2');
  });

  it('los enlaces se abren en otra pestaña de forma segura', async () => {
    const session = await loginAs(uniqueEmail());
    await apiCreateUrl(session.token, 'https://example.com');
    stop = start();
    await waitFor(() => rows().length === 1);
    for (const a of $$<HTMLAnchorElement>('tbody a')) {
      expect(a.target).toBe('_blank');
      expect(a.rel).toBe('noopener noreferrer');
      expect(a.href).toMatch(/^https?:/);
    }
  });

  it('el contenido de las URLs se muestra como texto, nunca como HTML', async () => {
    const session = await loginAs(uniqueEmail());
    await apiCreateUrl(session.token, 'https://example.com/<img src=x onerror=alert(1)>?q=<script>alert(2)</script>');
    stop = start();
    await waitFor(() => rows().length === 1);
    expect(document.querySelectorAll('tbody img, tbody script, main script')).toHaveLength(0);
    expect(cell(rows()[0]!, 1).textContent).toMatch(/^https:\/\/example\.com\//);
  });

  it('el selector de periodo vuelve a pedir los datos con ese periodo', async () => {
    await openDashboard();
    const select = $<HTMLSelectElement>('#period');
    select.value = '7';
    select.dispatchEvent(new Event('change'));
    await waitFor(() => /últimos 7 días/.test($('.stat.trend .stat-label').textContent ?? ''), 'periodo de 7 días');
    expect(env.fetchCalls).toContain('GET /dashboard?days=7&limit=10&offset=0');
  });

  it('pagina de 10 en 10 con Anterior y Siguiente', async () => {
    const session = await loginAs(uniqueEmail());
    const created: string[] = [];
    for (let i = 0; i < 12; i++) created.push((await apiCreateUrl(session.token, `https://sitio${i}.com`)).code);
    const newestFirst = [...created].reverse();

    stop = start();
    await waitFor(() => rows().length === 10, 'primera página');
    expect(codes()).toEqual(newestFirst.slice(0, 10));
    expect($('#range').textContent).toBe('Mostrando 1–10 de 12');
    expect($<HTMLButtonElement>('#prev').disabled).toBe(true);
    expect($<HTMLButtonElement>('#next').disabled).toBe(false);

    $<HTMLButtonElement>('#next').click();
    await waitFor(() => rows().length === 2, 'segunda página');
    expect(codes()).toEqual(newestFirst.slice(10));
    expect($('#range').textContent).toBe('Mostrando 11–12 de 12');
    expect($<HTMLButtonElement>('#next').disabled).toBe(true);

    $<HTMLButtonElement>('#prev').click();
    await waitFor(() => rows().length === 10, 'volver a la primera');
    expect(codes()).toEqual(newestFirst.slice(0, 10));
  });

  it('Copiar escribe el enlace corto en el portapapeles', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const session = await loginAs(uniqueEmail());
    const url = await apiCreateUrl(session.token, 'https://example.com');
    stop = start();
    await waitFor(() => rows().length === 1);

    const button = $<HTMLButtonElement>('tbody button');
    button.click();
    await waitFor(() => button.textContent === 'Copiado');
    expect(writeText).toHaveBeenCalledWith(url.shortUrl);
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('si no se puede copiar lo dice', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const session = await loginAs(uniqueEmail());
    await apiCreateUrl(session.token, 'https://example.com');
    stop = start();
    await waitFor(() => rows().length === 1);
    const button = $<HTMLButtonElement>('tbody button');
    button.click();
    await waitFor(() => button.textContent === 'No se pudo copiar');
  });
});

describe('dashboard: crear una URL', () => {
  it('sin alias: genera un código aleatorio, lo muestra arriba y actualiza las estadísticas', async () => {
    const session = await openDashboard();
    type('#url', 'https://example.com/una/ruta/muy/larga');
    submit('.create-form');

    await waitFor(() => rows().length === 1, 'fila nueva');
    const code = rows()[0]!.dataset.code!;
    expect(code).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(cell(rows()[0]!, 1).textContent).toBe('https://example.com/una/ruta/muy/larga');
    expect(formSuccess().hidden).toBe(false);
    expect(formSuccess().textContent).toContain(`/${code}`);
    expect($<HTMLInputElement>('#url').value).toBe('');
    expect($('#stat-urls').textContent).toBe('1');
    expect($('#stat-unused').textContent).toBe('1');
    expect($('.empty')).toBeNull();
    expect(env.fetchCalls).toContain('POST /urls');

    // Realmente se guardó, asociada al usuario autenticado.
    expect(env.db.prepare('SELECT user_id FROM urls WHERE code = ?').get(code)).toEqual({ user_id: session.user.id });
    expect((await apiVisit(code)).headers.get('location')).toBe('https://example.com/una/ruta/muy/larga');
  });

  it('con alias: el alias es el código y el enlace corto funciona', async () => {
    await openDashboard();
    type('#url', 'https://example.com/destino');
    type('#alias', 'mi-enlace-propio');
    submit('.create-form');

    await waitFor(() => rows().length === 1, 'fila nueva');
    expect(rows()[0]!.dataset.code).toBe('mi-enlace-propio');
    expect(cell(rows()[0]!, 0).textContent).toBe('/mi-enlace-propio');
    expect(cell(rows()[0]!, 0).querySelector('a')!.getAttribute('href')).toBe(`${env.base}/mi-enlace-propio`);
    expect(formSuccess().textContent).toContain('mi-enlace-propio');
    expect($<HTMLInputElement>('#alias').value).toBe('');

    const visit = await apiVisit('mi-enlace-propio');
    expect(visit.status).toBe(302);
    expect(visit.headers.get('location')).toBe('https://example.com/destino');
  });

  it('una URL nueva aparece la primera aunque estemos en otra página', async () => {
    const session = await loginAs(uniqueEmail());
    for (let i = 0; i < 11; i++) await apiCreateUrl(session.token, `https://sitio${i}.com`);
    stop = start();
    await waitFor(() => rows().length === 10);
    $<HTMLButtonElement>('#next').click();
    await waitFor(() => rows().length === 1);

    type('#url', 'https://nueva.com');
    type('#alias', 'la-nueva');
    submit('.create-form');
    await waitFor(() => rows().length === 10 && rows()[0]!.dataset.code === 'la-nueva', 'vuelve a la primera página');
    expect($('#range').textContent).toBe('Mostrando 1–10 de 12');
  });

  it('alias ya en uso (de otro usuario): error claro, se conservan los datos y se puede reintentar', async () => {
    const other = await apiRegister(uniqueEmail(), 'Otro');
    await apiCreateUrl(other.token, 'https://de-otro.com', 'ocupado');
    await openDashboard();

    type('#url', 'https://mia.com');
    type('#alias', 'ocupado');
    submit('.create-form');
    await waitFor(() => !formAlert().hidden, 'mensaje de error');
    expect(formAlert().textContent).toMatch(/Ese alias ya está en uso/);
    expect(formAlert().textContent).not.toMatch(/cuenta|email/i);
    expect(rows()).toHaveLength(0);
    expect($<HTMLInputElement>('#url').value).toBe('https://mia.com');
    expect($<HTMLInputElement>('#alias').value).toBe('ocupado');
    expect($<HTMLButtonElement>('.create-form button[type=submit]').disabled).toBe(false);

    type('#alias', 'libre-123');
    submit('.create-form');
    await waitFor(() => rows().length === 1);
    expect(formAlert().hidden).toBe(true);
    expect(rows()[0]!.dataset.code).toBe('libre-123');
  });

  it('alias reservado: muestra el error de la API', async () => {
    await openDashboard();
    type('#url', 'https://example.com');
    type('#alias', 'docs');
    submit('.create-form');
    await waitFor(() => !formAlert().hidden);
    expect(formAlert().textContent).toBe('Ese alias está reservado, elige otro');
    expect(rows()).toHaveLength(0);
  });

  it('validación en cliente: errores por campo y NO se llama a la API', async () => {
    await openDashboard();
    const before = [...env.fetchCalls];

    submit('.create-form');
    expect($('#url-msg').textContent).toMatch(/Escribe la URL/);
    expect(document.activeElement?.id).toBe('url');

    type('#url', 'ftp://example.com');
    submit('.create-form');
    expect($('#url-msg').textContent).toMatch(/http:\/\/ o https:\/\//);

    type('#url', 'https://example.com');
    type('#alias', 'con espacios');
    submit('.create-form');
    expect($('#url-msg').hidden).toBe(true);
    expect($('#alias-msg').textContent).toMatch(/entre 3 y 32 caracteres/);
    expect($('#alias').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement?.id).toBe('alias');

    expect(env.fetchCalls).toEqual(before); // ninguna petición nueva
  });

  it('evita envíos duplicados mientras se crea', async () => {
    await openDashboard();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      env.fetchCalls.push(`${init?.method ?? 'GET'} ${input}`);
      if (init?.method === 'POST') await gate;
      return realFetch(new URL(input, env.base), init);
    });
    type('#url', 'https://example.com');
    submit('.create-form');
    expect($<HTMLButtonElement>('.create-form button[type=submit]').disabled).toBe(true);
    submit('.create-form');
    release();
    await waitFor(() => rows().length === 1);
    expect(env.fetchCalls.filter((c) => c === 'POST /urls')).toHaveLength(1);
  });

  it('si la sesión caduca al crear, vuelve a login con aviso', async () => {
    const session = await openDashboard();
    env.db.prepare('DELETE FROM users WHERE id = ?').run(session.user.id); // el token deja de ser válido
    type('#url', 'https://example.com');
    submit('.create-form');
    await waitFor(() => location.hash === '#/login' && $('h1')?.textContent === 'Iniciar sesión', 'redirección a login');
    expect(getSession()).toBeNull();
    expect($('.alert.info').textContent).toMatch(/sesión ha caducado/);
  });
});

describe('dashboard: errores y robustez', () => {
  it('si falla la carga muestra el error con "Reintentar", que funciona al recuperarse', async () => {
    await loginAs(uniqueEmail());
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    stop = start();
    await waitFor(() => $('.list .alert.error'), 'error de carga');
    expect($('.list .alert.error').textContent).toMatch(/No se pudo conectar con el servidor/);
    expect($('#stat-urls')).toBeNull();

    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => realFetch(new URL(input, env.base), init));
    $<HTMLButtonElement>('.list .alert button').click();
    await waitFor(() => $('#stat-urls'), 'datos tras reintentar');
    expect($('.list .alert.error')).toBeNull();
  });

  it('error 500 del servidor al cargar: mensaje claro', async () => {
    await loginAs(uniqueEmail());
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ error: { code: 'internal_error', message: 'Error interno del servidor' } }), { status: 500 }));
    stop = start();
    await waitFor(() => $('.list .alert.error'));
    expect($('.list .alert.error').textContent).toMatch(/Error del servidor/);
  });

  it('una respuesta que llega tarde no altera la pantalla actual (ya no es el dashboard)', async () => {
    const session = await loginAs(uniqueEmail());
    let respond!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => { respond = r; }));
    stop = start();
    await waitFor(() => $('.stats'), 'dashboard esperando respuesta');

    saveSession({ token: '', user: session.user }); // simula cerrar sesión: sesión inválida → login
    localStorage.clear();
    location.hash = '#/login';
    await waitFor(() => $('h1')?.textContent === 'Iniciar sesión');

    respond(new Response(JSON.stringify({
      period: { days: 30, from: '2026-01-01', to: '2026-01-30' },
      totals: { urls: 0, clicks: 0, urlsWithoutClicks: 0, avgClicksPerUrl: 0 },
      trend: { clicks: 0, previousClicks: 0, change: 0, changePercent: null, daily: [] },
      urls: { total: 0, limit: 10, offset: 0, items: [] },
    }), { status: 200 }));
    await new Promise((r) => setTimeout(r, 50));
    expect($('h1').textContent).toBe('Iniciar sesión');
    expect($('#stat-urls')).toBeNull();
  });

  it('si se cambia de periodo rápidamente, una respuesta antigua que llega tarde no pisa la nueva', async () => {
    await openDashboard();
    let releaseSlow!: () => void;
    const gate = new Promise<void>((r) => { releaseSlow = r; });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.includes('days=7&')) await gate; // la petición de 7 días tarda
      return realFetch(new URL(input, env.base), init);
    });
    const select = $<HTMLSelectElement>('#period');
    select.value = '7';
    select.dispatchEvent(new Event('change'));
    select.value = '90';
    select.dispatchEvent(new Event('change'));
    const label = () => $('.stat.trend .stat-label')?.textContent ?? '';
    await waitFor(() => /90 días/.test(label()), 'datos de 90 días');

    releaseSlow(); // llega la respuesta antigua (7 días)
    await new Promise((r) => setTimeout(r, 100));
    expect(label()).toMatch(/90 días/);
    expect(label()).not.toMatch(/7 días/);
  });

  it('cerrar sesión desde el dashboard vuelve a login y limpia la sesión', async () => {
    await openDashboard();
    $<HTMLButtonElement>('nav button').click();
    await waitFor(() => $('h1')?.textContent === 'Iniciar sesión');
    expect(getSession()).toBeNull();
    expect(takeFlash()).toBeNull();
  });
});

describe('utilidades de la interfaz', () => {
  it('validateNewUrl', () => {
    expect(validateNewUrl({ url: 'https://a.com', alias: '' })).toEqual({});
    expect(validateNewUrl({ url: 'https://a.com', alias: 'mi-alias_1' })).toEqual({});
    expect(Object.keys(validateNewUrl({ url: '', alias: '' }))).toEqual(['url']);
    expect(Object.keys(validateNewUrl({ url: 'javascript:alert(1)', alias: '' }))).toEqual(['url']);
    expect(Object.keys(validateNewUrl({ url: 'https://a.com', alias: 'ab' }))).toEqual(['alias']);
    expect(Object.keys(validateNewUrl({ url: 'https://a.com', alias: 'a'.repeat(33) }))).toEqual(['alias']);
    expect(Object.keys(validateNewUrl({ url: 'x', alias: '<b>' })).sort()).toEqual(['alias', 'url']);
  });

  it('safeHref solo admite http(s)', () => {
    expect(safeHref('https://example.com/a b')).toBe('https://example.com/a%20b');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
    for (const bad of ['javascript:alert(1)', 'data:text/html,<b>', 'ftp://x.com', 'no-es-url', '']) expect(safeHref(bad), bad).toBeNull();
  });

  it('formatNumber y formatPercent', () => {
    expect(formatNumber(1.5)).toBe('1,5');
    expect(formatNumber(0)).toBe('0');
    expect(formatPercent(33.333)).toBe('+33,3 %');
    expect(formatPercent(-12)).toBe('-12 %');
    expect(formatPercent(0)).toBe('0 %');
  });
});
