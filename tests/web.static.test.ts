import { readdirSync, readFileSync } from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { ALIAS_PATTERN, RESERVED_ALIASES } from '../src/modules/urls/urls.service.js';

describe('interfaz web estática', () => {
  const app = createApp();

  it('GET / sirve el HTML de la aplicación', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.text).toContain('<main id="app"');
    expect(res.text).toContain('<html lang="es">');
  });

  it('sirve los assets con su tipo correcto', async () => {
    const css = await request(app).get('/css/styles.css');
    expect(css.status).toBe(200);
    expect(css.headers['content-type']).toMatch(/css/);
    for (const file of ['main.js', 'app.js', 'api.js', 'session.js', 'dom.js', 'views/auth.js', 'views/dashboard.js']) {
      const js = await request(app).get(`/js/${file}`);
      expect(js.status, file).toBe(200);
      expect(js.headers['content-type'], file).toMatch(/javascript/);
    }
  });

  it('el HTML no tiene scripts ni estilos en línea y declara una CSP', () => {
    const html = readFileSync('public/index.html', 'utf-8');
    expect(html).toMatch(/Content-Security-Policy/);
    expect(html).toMatch(/script-src 'self'/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).not.toMatch(/\son\w+=/i);
  });

  it('todo lo que hay en la raíz de public/ es un alias reservado o no puede ser un código corto', () => {
    // Un nombre que encaje en ALIAS_PATTERN (sin punto) chocaría con GET /:code, salvo que esté reservado.
    for (const name of readdirSync('public')) {
      if (ALIAS_PATTERN.test(name)) expect(RESERVED_ALIASES, name).toContain(name);
    }
  });

  it('no rompe el resto: /health, /openapi.json, /docs, el redirect y el 404 siguen igual', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/openapi.json')).status).toBe(200);
    expect((await request(app).get('/docs/')).status).toBe(200);

    const unknown = await request(app).get('/ZZZZZZZ');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.message).toBe('Código no encontrado');
    const missing = await request(app).get('/no/existe');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
  });

  it('GET /:code sigue redirigiendo con la interfaz montada', async () => {
    const reg = await request(app).post('/auth/register').send({ email: 'w@example.com', password: 'password123', name: 'W' });
    const created = await request(app).post('/urls').set('Authorization', `Bearer ${reg.body.token}`).send({ url: 'https://example.com/x' });
    const res = await request(app).get(`/${created.body.code}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://example.com/x');
  });
});
