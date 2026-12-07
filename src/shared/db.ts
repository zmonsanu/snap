import Database from 'better-sqlite3';
import { config } from '../config.js';

/** Esquema compartido que se crea al abrir la base de datos. */
const USERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    name          TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ) STRICT;
`;

/** Abre la base de datos SQLite (better-sqlite3 directo, sin ORM) y crea el esquema base. */
export function openDatabase(file = config.dbFile): Database.Database {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(USERS_SCHEMA);
  return db;
}
