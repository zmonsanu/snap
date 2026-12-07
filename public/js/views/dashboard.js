// @ts-check
import { ApiError, createUrl, getDashboard } from '../api.js';
import { h } from '../dom.js';
import { formatDate, formatNumber, formatPercent, safeHref } from '../format.js';
import { getSession } from '../session.js';
import { describeError } from './auth.js';

const PAGE_SIZE = 10;
const PERIODS = [7, 30, 90];
const ALIAS_PATTERN = /^[0-9A-Za-z_-]{3,32}$/;

/**
 * Mensaje para un fallo al crear una URL (el 409 aquí significa "alias ya en uso", no "email duplicado").
 * @param {unknown} err
 */
export function describeCreateError(err) {
  if (err instanceof ApiError && err.status === 409) return 'Ese alias ya está en uso. Elige otro o déjalo vacío para generar uno aleatorio.';
  return describeError(err, 'register');
}

/**
 * Validación en cliente del formulario de creación (la API valida igualmente).
 * @param {{ url: string, alias: string }} values
 * @returns {Record<string, string>}
 */
export function validateNewUrl({ url, alias }) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (url.trim() === '') errors.url = 'Escribe la URL que quieres acortar.';
  else if (safeHref(url.trim()) === null) errors.url = 'Escribe una URL válida que empiece por http:// o https://.';
  if (alias.trim() !== '' && !ALIAS_PATTERN.test(alias.trim())) {
    errors.alias = 'El alias debe tener entre 3 y 32 caracteres: letras, números, guion (-) o guion bajo (_).';
  }
  return errors;
}

/**
 * Pantalla principal: estadísticas, formulario para crear URLs y tabla paginada de las URLs del usuario.
 * Devuelve una función que la desactiva (las respuestas que lleguen después se ignoran).
 * @param {HTMLElement} root
 * @returns {() => void}
 */
export function renderDashboard(root) {
  let active = true;
  const state = { days: 30, offset: 0 };

  // ---- Cabecera con selector de periodo ----
  const periodSelect = /** @type {HTMLSelectElement} */ (
    h('select', { id: 'period', name: 'period' }, ...PERIODS.map((d) =>
      h('option', { value: d, selected: d === state.days }, `Últimos ${d} días`))));
  periodSelect.addEventListener('change', () => {
    state.days = Number(periodSelect.value);
    state.offset = 0;
    load();
  });
  const header = h('div', { className: 'page-header' },
    h('div', null,
      h('h1', null, 'Mis URLs'),
      h('p', { className: 'lead' }, `Hola, ${getSession()?.user.name ?? ''}.`)),
    h('div', { className: 'field inline' }, h('label', { for: 'period' }, 'Periodo'), periodSelect));

  // ---- Formulario de creación ----
  const urlInput = h('input', { id: 'url', name: 'url', type: 'url', placeholder: 'https://example.com/una/ruta/larga', autocomplete: 'off', required: true, 'aria-describedby': 'url-msg' });
  const aliasInput = h('input', { id: 'alias', name: 'alias', type: 'text', placeholder: 'mi-enlace', autocomplete: 'off', maxlength: 32, 'aria-describedby': 'alias-hint alias-msg' });
  const formAlert = h('div', { className: 'alert error', role: 'alert', hidden: true });
  const formSuccess = h('div', { className: 'alert success', role: 'status', hidden: true });
  const submitBtn = h('button', { className: 'btn', type: 'submit' }, 'Acortar');
  const urlMsg = h('p', { className: 'error', id: 'url-msg', hidden: true });
  const aliasMsg = h('p', { className: 'error', id: 'alias-msg', hidden: true });
  const form = h('form', { className: 'create-form', novalidate: true },
    h('h2', null, 'Crear una URL corta'),
    formAlert, formSuccess,
    h('div', { className: 'form-row' },
      h('div', { className: 'field grow' }, h('label', { for: 'url' }, 'URL larga'), urlInput, urlMsg),
      h('div', { className: 'field' },
        h('label', { for: 'alias' }, 'Alias (opcional)'), aliasInput,
        h('p', { className: 'hint', id: 'alias-hint' }, '3–32 caracteres: letras, números, - y _. Vacío = código aleatorio.'),
        aliasMsg),
      h('div', { className: 'field align-end' }, submitBtn)));

  /** @param {HTMLElement} input @param {HTMLElement} msg @param {string | null} message */
  function setFieldError(input, msg, message) {
    msg.textContent = message ?? '';
    msg.hidden = message === null;
    if (message === null) input.removeAttribute('aria-invalid');
    else input.setAttribute('aria-invalid', 'true');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (/** @type {HTMLButtonElement} */ (submitBtn).disabled) return;
    const url = /** @type {HTMLInputElement} */ (urlInput).value.trim();
    const alias = /** @type {HTMLInputElement} */ (aliasInput).value.trim();

    const errors = validateNewUrl({ url, alias });
    setFieldError(urlInput, urlMsg, errors.url ?? null);
    setFieldError(aliasInput, aliasMsg, errors.alias ?? null);
    formAlert.hidden = true;
    formSuccess.hidden = true;
    if (errors.url || errors.alias) {
      (errors.url ? urlInput : aliasInput).focus();
      return;
    }

    /** @type {HTMLButtonElement} */ (submitBtn).disabled = true;
    submitBtn.textContent = 'Acortando…';
    try {
      const created = await createUrl(url, alias);
      if (!active) return;
      const href = safeHref(created.shortUrl);
      formSuccess.replaceChildren('URL creada: ', href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, created.shortUrl) : created.shortUrl);
      formSuccess.hidden = false;
      /** @type {HTMLInputElement} */ (urlInput).value = '';
      /** @type {HTMLInputElement} */ (aliasInput).value = '';
      state.offset = 0; // la nueva URL es la más reciente: aparece en la primera página
      load();
    } catch (err) {
      if (!active) return;
      formAlert.textContent = describeCreateError(err);
      formAlert.hidden = false;
    } finally {
      if (active) {
        /** @type {HTMLButtonElement} */ (submitBtn).disabled = false;
        submitBtn.textContent = 'Acortar';
      }
    }
  });

  // ---- Zonas dinámicas ----
  const statsBox = h('section', { className: 'stats', 'aria-label': 'Estadísticas' });
  const listBox = h('section', { className: 'list', 'aria-label': 'Tus URLs' });
  root.replaceChildren(h('div', { className: 'panel' }, header, statsBox, form, listBox));
  statsBox.append(h('p', { className: 'muted' }, 'Cargando…'));

  /** @param {string} label @param {string} value @param {string} [id] */
  const stat = (label, value, id) =>
    h('div', { className: 'stat' }, h('span', { className: 'stat-label' }, label), h('strong', { className: 'stat-value', id }, value));

  /** @param {import('../api.js').DashboardData} data */
  function renderStats(data) {
    const { totals, trend, period } = data;
    const hasPrevious = trend.changePercent !== null;
    const direction = trend.change > 0 ? 'up' : trend.change < 0 ? 'down' : 'flat';
    const arrow = trend.change > 0 ? '▲' : trend.change < 0 ? '▼' : '=';
    const delta = `${arrow} ${trend.change > 0 ? '+' : ''}${formatNumber(trend.change)}`;
    statsBox.replaceChildren(
      stat('URLs', formatNumber(totals.urls), 'stat-urls'),
      stat('Clicks totales', formatNumber(totals.clicks), 'stat-clicks'),
      stat('URLs sin clicks', formatNumber(totals.urlsWithoutClicks), 'stat-unused'),
      stat('Media de clicks por URL', formatNumber(totals.avgClicksPerUrl), 'stat-avg'),
      h('div', { className: 'stat trend' },
        h('span', { className: 'stat-label' }, `Clicks de los últimos ${period.days} días`),
        h('strong', { className: 'stat-value', id: 'stat-trend' }, formatNumber(trend.clicks)),
        h('span', { className: `delta ${direction}`, id: 'stat-delta' },
          `${delta} ${hasPrevious ? `(${formatPercent(/** @type {number} */ (trend.changePercent))})` : '(sin datos del periodo anterior)'}`),
        h('span', { className: 'hint' }, `frente a ${formatNumber(trend.previousClicks)} en los ${period.days} días anteriores · días en UTC`)));
  }

  /** @param {import('../api.js').UrlStats} item */
  function row(item) {
    const short = safeHref(item.shortUrl);
    const target = safeHref(item.url);
    const copyBtn = h('button', { className: 'btn link small', type: 'button' }, 'Copiar');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.shortUrl);
        copyBtn.textContent = 'Copiado';
      } catch {
        copyBtn.textContent = 'No se pudo copiar';
      }
      setTimeout(() => { copyBtn.textContent = 'Copiar'; }, 1500);
    });
    return h('tr', { 'data-code': item.code },
      h('td', { 'data-label': 'Enlace corto' },
        short ? h('a', { href: short, target: '_blank', rel: 'noopener noreferrer' }, `/${item.code}`) : `/${item.code}`),
      h('td', { className: 'dest', 'data-label': 'Destino', title: item.url },
        target ? h('a', { href: target, target: '_blank', rel: 'noopener noreferrer' }, item.url) : item.url),
      h('td', { 'data-label': 'Creada' }, formatDate(item.createdAt)),
      h('td', { className: 'num', 'data-label': 'Clicks totales' }, formatNumber(item.totalClicks)),
      h('td', { className: 'num', 'data-label': `Clicks (${state.days} días)` }, formatNumber(item.periodClicks)),
      h('td', { className: 'actions' }, copyBtn));
  }

  /** @param {import('../api.js').DashboardData} data */
  function renderList(data) {
    const { items, total, offset, limit } = data.urls;
    if (total === 0) {
      listBox.replaceChildren(h('h2', null, 'Tus URLs'), h('p', { className: 'empty' }, 'Aún no tienes ninguna URL. Crea la primera con el formulario de arriba.'));
      return;
    }
    const from = offset + 1;
    const to = offset + items.length;
    const prev = h('button', { className: 'btn link', type: 'button', id: 'prev', disabled: offset === 0 }, 'Anterior');
    const next = h('button', { className: 'btn link', type: 'button', id: 'next', disabled: offset + limit >= total }, 'Siguiente');
    prev.addEventListener('click', () => { state.offset = Math.max(0, offset - limit); load(); });
    next.addEventListener('click', () => { state.offset = offset + limit; load(); });

    listBox.replaceChildren(
      h('h2', null, 'Tus URLs'),
      h('div', { className: 'table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null,
            ...['Enlace corto', 'Destino', 'Creada', 'Clicks totales', `Clicks (${state.days} días)`, ''].map((t, i) =>
              h('th', { scope: 'col', className: i === 3 || i === 4 ? 'num' : undefined }, t)))),
          h('tbody', null, ...items.map(row)))),
      h('div', { className: 'pager' },
        h('span', { className: 'muted', id: 'range' }, `Mostrando ${from}–${to} de ${total}`), prev, next));
  }

  async function load() {
    const requestId = ++lastRequest;
    listBox.setAttribute('aria-busy', 'true');
    try {
      const data = await getDashboard({ days: state.days, limit: PAGE_SIZE, offset: state.offset });
      if (!active || requestId !== lastRequest) return; // pantalla cambiada o respuesta antigua
      renderStats(data);
      renderList(data);
    } catch (err) {
      if (!active || requestId !== lastRequest) return;
      const retry = h('button', { className: 'btn link', type: 'button' }, 'Reintentar');
      retry.addEventListener('click', load);
      statsBox.replaceChildren();
      listBox.replaceChildren(h('div', { className: 'alert error', role: 'alert' }, describeError(err, 'register'), ' ', retry));
    } finally {
      if (active && requestId === lastRequest) listBox.removeAttribute('aria-busy');
    }
  }
  let lastRequest = 0;

  load();
  return () => { active = false; };
}
