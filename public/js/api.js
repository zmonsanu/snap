// @ts-check
import { clearSession, getSession, setFlash } from './session.js';

/** Error de la API o de red. `status` es 0 si no hubo respuesta. */
export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   */
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** @type {() => void} */
let onSessionExpired = () => {};

/** Se invoca cuando una petición autenticada recibe 401 (token caducado o inválido). @param {() => void} handler */
export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler;
}

/**
 * Petición JSON a la API. Añade `Authorization: Bearer` si hay sesión y `auth` es true.
 * Lanza `ApiError` con el `{ error: { code, message } }` de la API.
 * @param {string} method
 * @param {string} path
 * @param {{ body?: unknown, auth?: boolean }} [options]
 * @returns {Promise<any>}
 */
export async function request(method, path, { body, auth = true } = {}) {
  /** @type {Record<string, string>} */
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const session = auth ? getSession() : null;
  if (session) headers.Authorization = `Bearer ${session.token}`;

  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'network', 'No se pudo conectar con el servidor. Comprueba tu conexión e inténtalo de nuevo.');
  }

  if (res.status === 204) return null;
  /** @type {any} */
  let data = null;
  try {
    data = await res.json();
  } catch {
    // respuesta sin JSON
  }

  if (!res.ok) {
    if (res.status === 401 && session) {
      clearSession();
      setFlash('Tu sesión ha caducado. Inicia sesión de nuevo.');
      onSessionExpired();
    }
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Error ${res.status}`);
  }
  return data;
}

/**
 * @typedef {import('./session.js').Session} Session
 */

/** @param {string} email @param {string} password @returns {Promise<Session>} */
export const login = (email, password) => request('POST', '/auth/login', { body: { email, password }, auth: false });

/** @param {string} email @param {string} password @param {string} name @returns {Promise<Session>} */
export const register = (email, password, name) =>
  request('POST', '/auth/register', { body: { email, password, name }, auth: false });

/**
 * @typedef {{ code: string, url: string, shortUrl: string, createdAt: string, totalClicks: number, periodClicks: number }} UrlStats
 * @typedef {{
 *   period: { days: number, from: string, to: string },
 *   totals: { urls: number, clicks: number, urlsWithoutClicks: number, avgClicksPerUrl: number },
 *   trend: { clicks: number, previousClicks: number, change: number, changePercent: number | null,
 *            daily: { date: string, clicks: number }[] },
 *   urls: { total: number, limit: number, offset: number, items: UrlStats[] }
 * }} DashboardData
 * @typedef {{ code: string, url: string, shortUrl: string, userId: number | null, createdAt: string }} CreatedUrl
 */

/** Dashboard del usuario autenticado. @param {{ days: number, limit: number, offset: number }} query @returns {Promise<DashboardData>} */
export const getDashboard = ({ days, limit, offset }) => request('GET', `/dashboard?days=${days}&limit=${limit}&offset=${offset}`);

/** Acorta una URL; `alias` es opcional (vacío = código aleatorio). @param {string} url @param {string} [alias] @returns {Promise<CreatedUrl>} */
export const createUrl = (url, alias) => request('POST', '/urls', { body: alias ? { url, alias } : { url } });
