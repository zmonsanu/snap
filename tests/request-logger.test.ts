import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

describe('requestLogger', () => {
  afterEach(() => vi.restoreAllMocks());

  it('registra método, ruta, código y tiempo, sin query ni body', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await request(createApp()).post('/nope?token=abc').send({ password: 'secreto' });

    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toMatch(/^POST \/nope → 404 \(\d+ms\)$/);
    expect(line).not.toContain('secreto');
    expect(line).not.toContain('token');
  });
});
