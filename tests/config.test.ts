import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('usa los valores por defecto cuando no hay variables de entorno', () => {
    expect(loadConfig({})).toEqual({ port: 3000, env: 'development', dbFile: 'snap.db', jwtSecret: 'dev-only-insecure-secret' });
  });

  it('lee los valores de las variables de entorno', () => {
    const cfg = loadConfig({ PORT: '8080', NODE_ENV: 'production', DATABASE_FILE: 'prod.db', JWT_SECRET: 's3cret' });
    expect(cfg).toEqual({ port: 8080, env: 'production', dbFile: 'prod.db', jwtSecret: 's3cret' });
  });

  it('lanza un error claro si falta DATABASE_FILE en producción', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_FILE/);
  });

  it('lanza un error claro si falta JWT_SECRET en producción', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_FILE: 'prod.db' })).toThrow(/JWT_SECRET/);
  });

  it('no exige DATABASE_FILE fuera de producción', () => {
    expect(() => loadConfig({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => loadConfig({ NODE_ENV: 'test' })).not.toThrow();
  });

  it('rechaza un PORT inválido', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
  });
});
