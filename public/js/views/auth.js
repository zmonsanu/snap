// @ts-check
import { ApiError, login, register } from '../api.js';
import { h } from '../dom.js';
import { saveSession, takeFlash } from '../session.js';

const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Convierte un error de la API en un mensaje claro para el usuario.
 * @param {unknown} err
 * @param {'login' | 'register'} mode
 */
export function describeError(err, mode) {
  if (!(err instanceof ApiError)) return 'Ha ocurrido un error inesperado. Inténtalo de nuevo.';
  if (err.status === 0) return err.message;
  if (err.status === 401 && mode === 'login') return 'Email o contraseña incorrectos.';
  if (err.status === 409) return 'Ya existe una cuenta con ese email. Prueba a iniciar sesión.';
  if (err.status >= 500) return 'Error del servidor. Inténtalo de nuevo en unos minutos.';
  return err.message;
}

/**
 * Validación en cliente (la API valida igualmente). Devuelve errores por campo.
 * @param {'login' | 'register'} mode
 * @param {{ email: string, password: string, name: string }} values
 * @returns {Record<string, string>}
 */
export function validate(mode, { email, password, name }) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (mode === 'register' && name.trim() === '') errors.name = 'Escribe tu nombre.';
  if (email.trim() === '') errors.email = 'Escribe tu email.';
  else if (!EMAIL_PATTERN.test(email.trim())) errors.email = 'El email no parece válido.';
  if (password === '') errors.password = 'Escribe tu contraseña.';
  else if (mode === 'register' && password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`;
  }
  return errors;
}

/**
 * Pantalla de login o registro.
 * @param {HTMLElement} root
 * @param {'login' | 'register'} mode
 * @param {{ onSuccess: () => void }} handlers
 */
export function renderAuth(root, mode, { onSuccess }) {
  const isRegister = mode === 'register';
  const flash = isRegister ? null : takeFlash();

  /** @param {string} id @param {string} label @param {Record<string, any>} attrs @param {string} [hint] */
  const field = (id, label, attrs, hint) =>
    h('div', { className: 'field' },
      h('label', { for: id }, label),
      h('input', { id, name: id, 'aria-describedby': `${id}-msg`, ...attrs }),
      hint ? h('p', { className: 'hint' }, hint) : null,
      h('p', { className: 'error', id: `${id}-msg`, hidden: true }));

  const nameField = isRegister ? field('name', 'Nombre', { type: 'text', autocomplete: 'name', required: true }) : null;
  const emailField = field('email', 'Email', { type: 'email', autocomplete: 'email', required: true });
  const passwordField = field(
    'password', 'Contraseña',
    { type: 'password', autocomplete: isRegister ? 'new-password' : 'current-password', required: true },
    isRegister ? `Mínimo ${MIN_PASSWORD_LENGTH} caracteres.` : undefined,
  );

  const alert = h('div', { className: 'alert error', role: 'alert', hidden: true });
  const submit = h('button', { className: 'btn block', type: 'submit' }, isRegister ? 'Crear cuenta' : 'Iniciar sesión');
  const form = h('form', { novalidate: true }, alert, nameField, emailField, passwordField, submit);

  const card = h('section', { className: 'card' },
    h('h1', null, isRegister ? 'Crear cuenta' : 'Iniciar sesión'),
    h('p', { className: 'lead' }, isRegister ? 'Regístrate para acortar tus URLs.' : 'Accede a tus URLs y a tus estadísticas.'),
    flash ? h('div', { className: 'alert info', role: 'status' }, flash) : null,
    form,
    h('p', { className: 'switch' },
      isRegister ? '¿Ya tienes cuenta? ' : '¿No tienes cuenta? ',
      h('a', { href: isRegister ? '#/login' : '#/register' }, isRegister ? 'Inicia sesión' : 'Regístrate')),
  );
  root.replaceChildren(card);

  /** @param {string} id */
  const input = (id) => /** @type {HTMLInputElement | null} */ (form.querySelector(`#${id}`));
  const value = (/** @type {string} */ id) => input(id)?.value ?? '';

  /** @param {string} id @param {string | null} message */
  function setFieldError(id, message) {
    const msg = /** @type {HTMLElement} */ (form.querySelector(`#${id}-msg`));
    msg.textContent = message ?? '';
    msg.hidden = message === null;
    if (message === null) input(id)?.removeAttribute('aria-invalid');
    else input(id)?.setAttribute('aria-invalid', 'true');
  }

  /** @param {string | null} message */
  function setAlert(message) {
    alert.textContent = message ?? '';
    alert.hidden = message === null;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (/** @type {HTMLButtonElement} */ (submit).disabled) return;

    const values = { email: value('email'), password: value('password'), name: value('name') };
    const errors = validate(mode, values);
    for (const id of ['name', 'email', 'password']) if (input(id)) setFieldError(id, errors[id] ?? null);
    setAlert(null);
    const firstInvalid = ['name', 'email', 'password'].find((id) => errors[id]);
    if (firstInvalid) {
      input(firstInvalid)?.focus();
      return;
    }

    const label = submit.textContent;
    /** @type {HTMLButtonElement} */ (submit).disabled = true;
    submit.textContent = isRegister ? 'Creando cuenta…' : 'Entrando…';
    try {
      const session = isRegister
        ? await register(values.email.trim(), values.password, values.name.trim())
        : await login(values.email.trim(), values.password);
      saveSession(session);
      onSuccess();
    } catch (err) {
      setAlert(describeError(err, mode));
      const pw = input('password');
      if (pw) {
        pw.value = '';
        if (!isRegister) pw.focus();
      }
      /** @type {HTMLButtonElement} */ (submit).disabled = false;
      submit.textContent = label;
    }
  });

  input(isRegister ? 'name' : 'email')?.focus();
}
