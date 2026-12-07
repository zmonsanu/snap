// @ts-check

const numberFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' });

/** @param {number} n */
export const formatNumber = (n) => numberFormat.format(n);

/** Con signo explícito: `+33,3 %`, `-12 %`, `0 %`. @param {number} n */
export const formatPercent = (n) => `${n > 0 ? '+' : ''}${numberFormat.format(n)} %`;

/** Fecha y hora locales a partir de un ISO UTC. @param {string} iso */
export function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
}

/**
 * Devuelve la URL normalizada solo si es http(s); `null` en cualquier otro caso (p. ej. `javascript:`),
 * para no crear nunca un enlace peligroso aunque el dato venga de la base de datos.
 * @param {string} value
 * @returns {string | null}
 */
export function safeHref(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
