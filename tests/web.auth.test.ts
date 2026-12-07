// @vitest-environment jsdom
/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, request as apiRequest, setSessionExpiredHandler } from '../public/js/api.js';
import { start } from '../public/js/app.js';
import { h } from '../public/js/dom.js';
import { clearSession, getSession, saveSession, setFlash, takeFlash } from '../public/js/session.js';
import { describeError, validate } from '../public/js/views/auth.js';
import { $, apiRegister, env, loginAs, submit, type, useWebEnv, waitFor } from './helpers/web.js';

useWebEnv();

// Esperan a que la pantalla esté pintada (no solo a que cambie el hash, que ocurre antes del render).
const atDashboard = () => location.hash === '#/dashboard' && $('h1')?.textContent === 'Mis URLs';
const atLogin = () => location.hash === '#/login' && $('h1')?.textContent === 'Iniciar sesión';
const atRegister = () => location.hash === '#/register' && $('h1')?.textContent === 'Crear cuenta';
const alertText = () => $('.alert.error').textContent;

describe('lógica pura', () => {
  it('validate: registro y login', () => {
    expect(validate('register', { email: '', password: '', name: '' })).toEqual({
      name: 'Escribe tu nombre.', email: 'Escribe tu email.', password: 'Escribe tu contraseña.',
    });
    expect(validate('register', { email: 'x', password: 'corta', name: 'A' })).toEqual({
      email: 'El email no parece válido.', password: 'La contraseña debe tener al menos 8 caracteres.',
    });
    expect(validate('register', { email: 'a@b.com', password: 'password123', name: 'A' })).toEqual({});
    // En login no se exige longitud mínima (la API decide).
    expect(validate('login', { email: 'a@b.com', password: 'x', name: '' })).toEqual({});
  });

  it('describeError: mensajes claros por tipo de fallo', () => {
    expect(describeError(new ApiError(401, 'unauthorized', 'Credenciales inválidas'), 'login')).toMatch(/incorrectos/);
    expect(describeError(new ApiError(409, 'conflict', 'x'), 'register')).toMatch(/Ya existe una cuenta/);
    expect(describeError(new ApiError(400, 'bad_request', 'El email no es válido'), 'register')).toBe('El email no es válido');
    expect(describeError(new ApiError(500, 'internal_error', 'x'), 'login')).toMatch(/Error del servidor/);
    expect(describeError(new ApiError(0, 'network', 'No se pudo conectar'), 'login')).toBe('No se pudo conectar');
    expect(describeError(new Error('raro'), 'login')).toMatch(/inesperado/);
  });

  it('sesión: guarda, lee, descarta datos corruptos y limpia', () => {
    expect(getSession()).toBeNull();
    const session = { token: 't', user: { id: 1, email: 'a@b.com', name: 'Ana', createdAt: 'x' } };
    saveSession(session);
    expect(getSession()).toEqual(session);
    localStorage.setItem('snap.session', '{corrupto');
    expect(getSession()).toBeNull();
    expect(localStorage.getItem('snap.session')).toBeNull();
    saveSession(session);
    clearSession();
    expect(getSession()).toBeNull();
  });

  it('flash: se lee una sola vez', () => {
    setFlash('hola');
    expect(takeFlash()).toBe('hola');
    expect(takeFlash()).toBeNull();
  });

  it('h(): el texto de usuario nunca se interpreta como HTML', () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const el = h('p', { title: evil }, evil);
    expect(el.children).toHaveLength(0);
    expect(el.textContent).toBe(evil);
    expect(el.getAttribute('title')).toBe(evil);
  });

  it('api: añade Bearer si hay sesión, no lo añade con auth:false y expira la sesión en un 401', async () => {
    const headers: Record<string, string>[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      headers.push(init.headers as Record<string, string>);
      return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Token inválido' } }), { status: 401 });
    });
    const expired = vi.fn();
    setSessionExpiredHandler(expired);
    saveSession({ token: 'tok', user: { id: 1, email: 'a@b.com', name: 'Ana', createdAt: 'x' } });

    await expect(apiRequest('GET', '/dashboard')).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(headers[0]!.Authorization).toBe('Bearer tok');
    expect(getSession()).toBeNull();
    expect(takeFlash()).toMatch(/caducado/);
    expect(expired).toHaveBeenCalledTimes(1);

    await expect(apiRequest('POST', '/auth/login', { body: {}, auth: false })).rejects.toMatchObject({ status: 401 });
    expect(headers[1]!.Authorization).toBeUndefined();
    expect(expired).toHaveBeenCalledTimes(1); // un 401 de login no es "sesión caducada"
    setSessionExpiredHandler(() => {});
  });
});

describe('pantallas de login y registro (jsdom + servidor real por HTTP)', () => {
  let stop: () => void;
  beforeEach(() => { stop = start(); });
  afterEach(() => { stop(); });

  it('sin sesión redirige a #/login y muestra el formulario', () => {
    expect(location.hash).toBe('#/login');
    expect($('h1').textContent).toBe('Iniciar sesión');
    expect(document.querySelectorAll('input')).toHaveLength(2);
    expect($('nav').children).toHaveLength(0);
  });

  it('los enlaces alternan entre login y registro', async () => {
    $<HTMLAnchorElement>('.switch a').click();
    await waitFor(atRegister, 'ir a registro');
    expect($('h1').textContent).toBe('Crear cuenta');
    expect(document.querySelectorAll('input')).toHaveLength(3);
    $<HTMLAnchorElement>('.switch a').click();
    await waitFor(atLogin, 'volver a login');
  });

  it('REGISTRO exitoso: guarda el token y redirige al dashboard', async () => {
    location.hash = '#/register';
    await waitFor(atRegister, 'pantalla de registro');
    type('#name', 'Ana');
    type('#email', 'Ana@Example.com');
    type('#password', 'password123');
    submit();

    await waitFor(atDashboard, 'redirección al dashboard');
    const session = getSession()!;
    expect(session.token.split('.')).toHaveLength(3); // JWT
    expect(session.user).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
    expect($('.lead').textContent).toBe('Hola, Ana.');
    expect($('nav').textContent).toContain('Ana');
    expect(env.fetchCalls[0]).toBe('POST /auth/register');
    expect(env.fetchCalls[1]).toMatch(/^GET \/dashboard\?/); // al entrar carga el dashboard con el token
  });

  it('LOGIN exitoso (también con el email en mayúsculas) y cerrar sesión', async () => {
    await apiRegister('bea@example.com', 'Bea');

    type('#email', 'BEA@EXAMPLE.COM');
    type('#password', 'password123');
    submit();
    await waitFor(atDashboard, 'redirección al dashboard');
    expect(getSession()!.user.name).toBe('Bea');
    expect($('.lead').textContent).toBe('Hola, Bea.');

    $<HTMLButtonElement>('nav button').click();
    await waitFor(atLogin, 'volver a login');
    expect(getSession()).toBeNull();
    expect($('nav').children).toHaveLength(0);
  });

  it('con sesión, #/login y #/register redirigen al dashboard; sin sesión, el dashboard redirige a login', async () => {
    await loginAs('guardia@example.com', 'Guardia');
    location.hash = '#/register';
    await waitFor(atDashboard, 'registro → dashboard');
    location.hash = '#/login';
    await waitFor(atDashboard, 'login → dashboard');

    clearSession();
    location.hash = '#/register';
    await waitFor(atRegister, 'sin sesión se ve el registro');
    location.hash = '#/dashboard';
    await waitFor(atLogin, 'dashboard sin sesión → login');
    location.hash = '#/ruta-inventada';
    await waitFor(atLogin, 'ruta desconocida → login');
  });

  it('login con contraseña incorrecta: error claro, sin sesión, y se puede reintentar', async () => {
    await apiRegister('carlos@example.com', 'Carlos');
    type('#email', 'carlos@example.com');
    type('#password', 'incorrecta!');
    submit();

    await waitFor(() => !$('.alert.error').hidden, 'mensaje de error');
    expect(alertText()).toBe('Email o contraseña incorrectos.');
    expect(getSession()).toBeNull();
    expect(location.hash).toBe('#/login');
    expect($<HTMLInputElement>('#email').value).toBe('carlos@example.com'); // conserva el email
    expect($<HTMLInputElement>('#password').value).toBe('');                // limpia la contraseña
    expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(false);
    expect($('button[type=submit]').textContent).toBe('Iniciar sesión');

    type('#password', 'password123');
    submit();
    await waitFor(atDashboard, 'login correcto tras reintentar');
  });

  it('login con un email inexistente da el mismo mensaje', async () => {
    type('#email', 'nadie@example.com');
    type('#password', 'password123');
    submit();
    await waitFor(() => !$('.alert.error').hidden);
    expect(alertText()).toBe('Email o contraseña incorrectos.');
  });

  it('registro con un email ya registrado: error 409 claro', async () => {
    await apiRegister('dani@example.com', 'Dani');
    location.hash = '#/register';
    await waitFor(atRegister, 'pantalla de registro');
    type('#name', 'Otro Dani');
    type('#email', 'DANI@example.com');
    type('#password', 'password123');
    submit();

    await waitFor(() => !$('.alert.error').hidden);
    expect(alertText()).toMatch(/Ya existe una cuenta con ese email/);
    expect(getSession()).toBeNull();
    expect(location.hash).toBe('#/register');
  });

  it('validación en cliente: errores por campo y NO se llama a la API', async () => {
    location.hash = '#/register';
    await waitFor(atRegister, 'pantalla de registro');
    type('#name', '');
    type('#email', 'no-es-email');
    type('#password', 'corta');
    submit();

    expect($('#name-msg').textContent).toBe('Escribe tu nombre.');
    expect($('#email-msg').textContent).toBe('El email no parece válido.');
    expect($('#password-msg').textContent).toMatch(/al menos 8 caracteres/);
    expect($('#email').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement?.id).toBe('name');
    expect(env.fetchCalls).toEqual([]);

    type('#name', 'Eva');
    type('#email', 'eva@example.com');
    type('#password', 'password123');
    submit();
    await waitFor(atDashboard);
    expect($('#email-msg')).toBeNull(); // la pantalla cambió: los errores antiguos desaparecen
  });

  it('error de red: mensaje claro y el botón vuelve a estar disponible', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    type('#email', 'a@b.com');
    type('#password', 'password123');
    submit();
    await waitFor(() => !$('.alert.error').hidden);
    expect(alertText()).toMatch(/No se pudo conectar con el servidor/);
    expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(false);
  });

  it('error 500 del servidor: mensaje claro', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ error: { code: 'internal_error', message: 'Error interno del servidor' } }), { status: 500 }));
    type('#email', 'a@b.com');
    type('#password', 'password123');
    submit();
    await waitFor(() => !$('.alert.error').hidden);
    expect(alertText()).toMatch(/Error del servidor/);
  });

  it('evita envíos duplicados mientras la petición está en curso', async () => {
    let resolveFetch!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((res) => { resolveFetch = res; }));
    type('#email', 'a@b.com');
    type('#password', 'password123');
    submit();
    expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(true);
    expect($('button[type=submit]').textContent).toBe('Entrando…');
    submit();
    resolveFetch(new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'x' } }), { status: 401 }));
    await waitFor(() => !$('.alert.error').hidden);
  });

  it('muestra el aviso de sesión caducada en el login', () => {
    stop();
    setFlash('Tu sesión ha caducado. Inicia sesión de nuevo.');
    stop = start();
    expect($('.alert.info').textContent).toMatch(/caducado/);
  });

  it('un nombre malicioso se guarda tal cual y se muestra como texto, sin crear elementos', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    location.hash = '#/register';
    await waitFor(atRegister, 'pantalla de registro');
    type('#name', evil);
    type('#email', 'evil@example.com');
    type('#password', 'password123');
    submit();
    await waitFor(atDashboard);
    expect($('.lead').textContent).toBe(`Hola, ${evil}.`);
    expect($('nav').textContent).toContain(evil);
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });
});
