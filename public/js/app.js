// @ts-check
import { setSessionExpiredHandler } from './api.js';
import { h } from './dom.js';
import { clearSession, getSession } from './session.js';
import { renderAuth } from './views/auth.js';
import { renderDashboard } from './views/dashboard.js';

const PUBLIC_ROUTES = ['/login', '/register'];
const HOME = '/dashboard';
const LOGIN = '/login';

/**
 * Arranca la aplicación: pinta la vista según `location.hash` y la repinta al cambiar.
 * Devuelve una función para detenerla (útil en tests).
 * @param {{ root?: HTMLElement, nav?: HTMLElement }} [options]
 * @returns {() => void}
 */
export function start({ root = /** @type {HTMLElement} */ (document.getElementById('app')),
                        nav = /** @type {HTMLElement} */ (document.getElementById('nav')) } = {}) {
  /** @param {string} path */
  const goto = (path) => {
    if (location.hash === `#${path}`) render();
    else location.hash = path; // dispara hashchange → render
  };

  /** Redirige sin añadir entrada al historial. @param {string} path */
  const redirect = (path) => {
    history.replaceState(null, '', `#${path}`);
    render();
  };

  function renderNav() {
    const session = getSession();
    if (!session) {
      nav.replaceChildren();
      return;
    }
    nav.replaceChildren(
      h('span', null, session.user.name),
      h('button', { className: 'btn link', type: 'button', onClick: logout }, 'Cerrar sesión'),
    );
  }

  function logout() {
    clearSession();
    goto(LOGIN);
  }

  /** Desactiva la vista actual (sus peticiones en curso dejan de pintar). */
  let dispose = () => {};

  function render() {
    dispose();
    dispose = () => {};
    const path = location.hash.replace(/^#/, '') || '/';
    const loggedIn = getSession() !== null;

    if (!loggedIn && !PUBLIC_ROUTES.includes(path)) return redirect(LOGIN);
    if (loggedIn && PUBLIC_ROUTES.includes(path)) return redirect(HOME);
    if (path !== HOME && !PUBLIC_ROUTES.includes(path)) return redirect(loggedIn ? HOME : LOGIN);

    renderNav();
    if (path === '/login') renderAuth(root, 'login', { onSuccess: () => goto(HOME) });
    else if (path === '/register') renderAuth(root, 'register', { onSuccess: () => goto(HOME) });
    else dispose = renderDashboard(root);
    document.title = `Snap · ${path === '/register' ? 'Crear cuenta' : path === '/login' ? 'Iniciar sesión' : 'Dashboard'}`;
  }

  setSessionExpiredHandler(() => redirect(LOGIN));
  window.addEventListener('hashchange', render);
  render();

  return () => {
    dispose();
    window.removeEventListener('hashchange', render);
    setSessionExpiredHandler(() => {});
  };
}
