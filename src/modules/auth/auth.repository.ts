import type Database from 'better-sqlite3';

export interface UserRecord {
  readonly id: number;
  readonly email: string;
  readonly passwordHash: string;
  readonly name: string;
  readonly createdAt: string;
}

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  name: string;
  created_at: string;
}

const toRecord = (r: UserRow): UserRecord => ({
  id: r.id,
  email: r.email,
  passwordHash: r.password_hash,
  name: r.name,
  createdAt: r.created_at,
});

export interface AuthRepository {
  /** Inserta; devuelve `null` si el email ya existe. */
  insert(email: string, passwordHash: string, name: string): UserRecord | null;
  findByEmail(email: string): UserRecord | undefined;
  findById(id: number): UserRecord | undefined;
}

/** La tabla `users` se crea en `openDatabase` (shared/db.ts). */
export function createAuthRepository(db: Database.Database): AuthRepository {
  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO users (email, password_hash, name) VALUES (?, ?, ?) ' +
      'RETURNING id, email, password_hash, name, created_at',
  );
  const findStmt = db.prepare('SELECT id, email, password_hash, name, created_at FROM users WHERE email = ?');

  const findByIdStmt = db.prepare('SELECT id, email, password_hash, name, created_at FROM users WHERE id = ?');

  return {
    findById: (id) => {
      const row = findByIdStmt.get(id) as UserRow | undefined;
      return row ? toRecord(row) : undefined;
    },
    insert: (email, passwordHash, name) => {
      const row = insertStmt.get(email, passwordHash, name) as UserRow | undefined;
      return row ? toRecord(row) : null;
    },
    findByEmail: (email) => {
      const row = findStmt.get(email) as UserRow | undefined;
      return row ? toRecord(row) : undefined;
    },
  };
}
