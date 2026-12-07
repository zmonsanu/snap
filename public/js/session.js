// @ts-check

const SESSION_KEY = 'snap.session';
const FLASH_KEY = 'snap.flash';

/**
 * @typedef {{ id: number, email: string, name: string, createdAt: string }} User
 * @typedef {{ token: string, user: User }} Session
 */

/**
 * Sesión guardada, o `null` si no hay o está corrupta (en ese caso se descarta).
 * @returns {Session | null}
 */
export function getSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (typeof session?.token === 'string' && typeof session?.user?.name === 'string') return session;
  } catch {
    // JSON corrupto: se trata como sin sesión
  }
  localStorage.removeItem(SESSION_KEY);
  return null;
}

/** @param {Session} session */
export function saveSession({ token, user }) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }));
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

/** Mensaje de un solo uso para mostrar tras una redirección (p. ej. sesión caducada). @param {string} message */
export function setFlash(message) {
  sessionStorage.setItem(FLASH_KEY, message);
}

/** @returns {string | null} */
export function takeFlash() {
  const message = sessionStorage.getItem(FLASH_KEY);
  sessionStorage.removeItem(FLASH_KEY);
  return message;
}
