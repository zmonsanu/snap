/// <reference lib="dom" />
// Utilidades compartidas por los tests de la interfaz (jsdom + servidor real por HTTP).
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { openDatabase } from '../../src/shared/db.js';
import { saveSession } from '../../public/js/session.js';

export const realFetch = globalThis.fetch;
export const env = { base: '', fetchCalls: [] as string[], db: undefined as unknown as ReturnType<typeof openDatabase> };

/** Registra los hooks: servidor real en un puerto libre y DOM limpio con el HTML de la aplicación. */
export function useWebEnv(): void {
  let server: Server;
  beforeAll(async () => {
    env.db = openDatabase(':memory:');
    server = createApp(env.db).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    env.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  beforeEach(() => {
    // Las rutas de la interfaz son relativas ("/auth/login"); en jsdom se resuelven contra el servidor real.
    env.fetchCalls = [];
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      env.fetchCalls.push(`${init?.method ?? 'GET'} ${input}`);
      return realFetch(new URL(input, env.base), init);
    });
    const html = new DOMParser().parseFromString(readFileSync('public/index.html', 'utf-8'), 'text/html');
    document.body.innerHTML = html.body.innerHTML;
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => [...document.querySelectorAll(sel)] as T[];
export const type = (sel: string, value: string) => { $<HTMLInputElement>(sel).value = value; };
export const submit = (form = 'form') => $<HTMLFormElement>(form).requestSubmit();

export async function waitFor(cond: () => unknown, what = 'condición') {
  for (let i = 0; i < 150; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timeout esperando: ${what}`);
}

const json = { 'Content-Type': 'application/json' };

/** Registra un usuario directamente en la API (sin pasar por la interfaz). */
export async function apiRegister(email: string, name = 'Test', password = 'password123') {
  const res = await realFetch(`${env.base}/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ email, password, name }) });
  return (await res.json()) as { token: string; user: { id: number; email: string; name: string; createdAt: string } };
}

/** Crea una URL directamente en la API. */
export async function apiCreateUrl(token: string, url: string, alias?: string) {
  const res = await realFetch(`${env.base}/urls`, {
    method: 'POST', headers: { ...json, Authorization: `Bearer ${token}` }, body: JSON.stringify(alias ? { url, alias } : { url }),
  });
  return (await res.json()) as { code: string; shortUrl: string };
}

/** Visita un código corto sin seguir la redirección (cuenta como click). */
export const apiVisit = (code: string) => realFetch(`${env.base}/${code}`, { redirect: 'manual' });

/** Crea un usuario real y deja su sesión guardada en el navegador simulado. */
export async function loginAs(email: string, name = 'Test') {
  const session = await apiRegister(email, name);
  saveSession(session);
  return session;
}
