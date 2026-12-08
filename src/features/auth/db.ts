/**
 * The saved-data database: one SQLite file on this computer, using the SQLite built into Node
 * (22.13 or newer), so there's nothing extra to install. Default location: .data/ask-an-advisor.db
 * (git ignores it). Set DATABASE_FILE in .env.local to put it somewhere else.
 *
 * Tables, all keyed by the signed-in person's email:
 *   users     email, name, first and last sign-in
 *   audits    each degree audit they uploaded (encrypted), newest first
 *   chats     each conversation: title (encrypted) and when it was last used
 *   messages  every question and answer in a chat (encrypted)
 *   what_if_audits  the what-if audit uploaded in Change of major, one per saved audit (encrypted)
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = 2;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  email        TEXT PRIMARY KEY,
  name         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audits (
  id           TEXT PRIMARY KEY,
  user_email   TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
  label_sealed TEXT NOT NULL,
  file_name    TEXT,
  fingerprint  TEXT NOT NULL,
  audit_sealed TEXT NOT NULL,
  context_sealed TEXT NOT NULL,
  uploaded_at  TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audits_by_user ON audits(user_email, last_used_at DESC);
CREATE TABLE IF NOT EXISTS chats (
  id           TEXT PRIMARY KEY,
  user_email   TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
  audit_id     TEXT,
  title_sealed TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chats_by_user ON chats(user_email, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id      TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  body_sealed  TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_by_chat ON messages(chat_id, id);
CREATE TABLE IF NOT EXISTS what_if_audits (
  id           TEXT PRIMARY KEY,
  user_email   TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
  audit_id     TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  what_if_sealed TEXT NOT NULL,
  uploaded_at  TEXT NOT NULL,
  UNIQUE (user_email, audit_id)
);
CREATE INDEX IF NOT EXISTS what_ifs_by_user ON what_if_audits(user_email, uploaded_at DESC);
`;

export function databaseFile(): string {
  const root = process.cwd();
  return process.env.DATABASE_FILE?.trim() || path.join(root, '.data', 'ask-an-advisor.db');
}

function openDatabase(file: string): DatabaseSync {
  // Loaded at run time so the bundler leaves Node's built-in SQLite alone.
  const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!sqlite) throw new Error('Saving chats needs Node.js 22.13 or newer. Run "node -v" to check, then update Node.');
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  migrate(db);
  return db;
}

/** Adds any new tables. Every statement is CREATE ... IF NOT EXISTS, so it is safe to run again. */
function migrate(db: DatabaseSync): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (version < SCHEMA_VERSION) {
    db.exec(SCHEMA);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
}

const KEY = '__askAnAdvisorDb';

/** The shared connection; reopened if DATABASE_FILE changes (tests use a throwaway file). */
export function db(): DatabaseSync {
  const g = globalThis as unknown as Record<string, { file: string; db: DatabaseSync; version?: number } | undefined>;
  const file = databaseFile();
  if (!g[KEY] || g[KEY]!.file !== file) {
    g[KEY]?.db.close();
    g[KEY] = { file, db: openDatabase(file), version: SCHEMA_VERSION };
  } else if (g[KEY]!.version !== SCHEMA_VERSION) {
    // A connection opened by older code before a hot reload: bring its tables up to date.
    migrate(g[KEY]!.db);
    g[KEY]!.version = SCHEMA_VERSION;
  }
  return g[KEY]!.db;
}

export function closeDatabase(): void {
  const g = globalThis as unknown as Record<string, { file: string; db: DatabaseSync } | undefined>;
  g[KEY]?.db.close();
  g[KEY] = undefined;
}
