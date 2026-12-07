import type Database from 'better-sqlite3';

export interface UrlRecord {
  readonly code: string;
  readonly url: string;
  readonly userId: number | null;
  readonly createdAt: string;
}

interface UrlRow {
  code: string;
  url: string;
  user_id: number | null;
  created_at: string;
}

const toRecord = (row: UrlRow): UrlRecord => ({ code: row.code, url: row.url, userId: row.user_id, createdAt: row.created_at });

/**
 * Crea las tablas `urls` y `clicks` si no existen (requiere `users`, creada en `openDatabase`).
 * `urls.click_count` es un contador denormalizado que `recordClick` mantiene en la misma
 * transacción que el insert del click: permite totales de por vida sin recorrer `clicks`.
 */
export function initUrlsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS urls (
      code        TEXT PRIMARY KEY,
      url         TEXT NOT NULL,
      user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      click_count INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_urls_created_at ON urls (created_at);

    CREATE TABLE IF NOT EXISTS clicks (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      code       TEXT NOT NULL REFERENCES urls (code) ON DELETE CASCADE,
      clicked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_clicks_code_time ON clicks (code, clicked_at);
  `);

  // Migraciones de bases creadas con esquemas anteriores.
  const hasColumn = (name: string) =>
    db.prepare("SELECT 1 FROM pragma_table_info('urls') WHERE name = ?").get(name) !== undefined;

  // Antes de la autenticación no existía `user_id`: las filas antiguas quedan sin propietario (NULL)
  // y nadie puede modificarlas ni borrarlas.
  if (!hasColumn('user_id')) {
    db.exec('ALTER TABLE urls ADD COLUMN user_id INTEGER REFERENCES users (id) ON DELETE CASCADE');
  }
  if (!hasColumn('click_count')) {
    db.exec('ALTER TABLE urls ADD COLUMN click_count INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE urls SET click_count = (SELECT COUNT(*) FROM clicks WHERE clicks.code = urls.code)');
  }

  // (user_id, created_at) sirve el listado paginado de un usuario sin ordenar; sustituye al índice por user_id.
  db.exec('DROP INDEX IF EXISTS idx_urls_user_id');
  db.exec('CREATE INDEX IF NOT EXISTS idx_urls_user_created ON urls (user_id, created_at)');
}

export interface UrlsRepository {
  /** Inserta; devuelve `null` si el código ya existe (colisión). */
  insert(code: string, url: string, userId: number): UrlRecord | null;
  findByCode(code: string): UrlRecord | undefined;
  list(): UrlRecord[];
  /** Borra por código; devuelve si había algo que borrar. */
  delete(code: string): boolean;
  /** Registra una visita (y suma al contador de la URL) de forma atómica. `at` es un ISO UTC. */
  recordClick(code: string, at?: string): void;
  /** Cambia el destino; devuelve el registro actualizado o `undefined` si no existe. */
  updateUrl(code: string, url: string): UrlRecord | undefined;
}

export function createUrlsRepository(db: Database.Database): UrlsRepository {
  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO urls (code, url, user_id) VALUES (?, ?, ?) RETURNING code, url, user_id, created_at',
  );
  const findStmt = db.prepare('SELECT code, url, user_id, created_at FROM urls WHERE code = ?');
  const updateStmt = db.prepare(
    'UPDATE urls SET url = ? WHERE code = ? RETURNING code, url, user_id, created_at',
  );
  const clickStmt = db.prepare('INSERT INTO clicks (code, clicked_at) VALUES (?, ?)');
  const countStmt = db.prepare('UPDATE urls SET click_count = click_count + 1 WHERE code = ?');
  const recordClick = db.transaction((code: string, at: string) => {
    clickStmt.run(code, at);
    countStmt.run(code);
  });
  const deleteStmt = db.prepare('DELETE FROM urls WHERE code = ?');
  const listStmt = db.prepare('SELECT code, url, user_id, created_at FROM urls ORDER BY created_at DESC, rowid DESC');

  return {
    insert: (code, url, userId) => {
      const row = insertStmt.get(code, url, userId) as UrlRow | undefined;
      return row ? toRecord(row) : null;
    },
    findByCode: (code) => {
      const row = findStmt.get(code) as UrlRow | undefined;
      return row ? toRecord(row) : undefined;
    },
    recordClick: (code, at = new Date().toISOString()) => recordClick(code, at),
    updateUrl: (code, url) => {
      const row = updateStmt.get(url, code) as UrlRow | undefined;
      return row ? toRecord(row) : undefined;
    },
    delete: (code) => deleteStmt.run(code).changes > 0,
    list: () => (listStmt.all() as UrlRow[]).map(toRecord),
  };
}
