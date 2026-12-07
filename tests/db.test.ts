import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/shared/db.js';

describe('openDatabase', () => {
  it('crea la tabla users con email único (sin distinguir mayúsculas)', () => {
    const db = openDatabase(':memory:');
    const cols = db.prepare("SELECT name FROM pragma_table_info('users')").all().map((c: any) => c.name);
    expect(cols).toEqual(['id', 'email', 'password_hash', 'name', 'created_at']);

    const insert = db.prepare('INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)');
    insert.run('a@x.com', 'hash', 'Ana');
    expect(() => insert.run('A@X.com', 'hash2', 'Otra')).toThrow(/UNIQUE/);
    const row = db.prepare('SELECT created_at FROM users').get() as { created_at: string };
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('es idempotente al reabrir', () => {
    expect(() => { openDatabase(':memory:'); openDatabase(':memory:'); }).not.toThrow();
  });
});
