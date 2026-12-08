import type { Db } from './db.ts';

// Each migration runs once, in order, inside a transaction. Never edit a released migration:
// add a new one instead.
const TS = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

export const MIGRATIONS: readonly string[] = [
  // 1 — foundation: settings, people, access, sessions, alerts, audit log
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE roles (
    id INTEGER PRIMARY KEY,
    key TEXT UNIQUE,
    name_en TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ${TS},
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE permissions (
    role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    action_key TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('allowed','approval','denied')),
    PRIMARY KEY (role_id, action_key)
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role_id INTEGER NOT NULL REFERENCES roles(id),
    code_lookup TEXT NOT NULL UNIQUE,
    code_hash TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','ar')),
    commission_bp INTEGER NOT NULL DEFAULT 0 CHECK (commission_bp BETWEEN 0 AND 10000),
    is_active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT ${TS},
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE special_codes (
    kind TEXT PRIMARY KEY CHECK (kind IN ('privacy','duress')),
    code_lookup TEXT NOT NULL UNIQUE,
    code_hash TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    mode TEXT NOT NULL CHECK (mode IN ('normal','privacy','duress')),
    device TEXT NOT NULL DEFAULT 'till',
    started_at TEXT NOT NULL DEFAULT ${TS},
    ended_at TEXT
  );

  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT ${TS},
    kind TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    seen_at TEXT
  );
  CREATE INDEX idx_alerts_at ON alerts(at);

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT ${TS},
    user_id INTEGER,
    approver_id INTEGER,
    session_mode TEXT,
    action_key TEXT NOT NULL,
    entity TEXT,
    entity_id TEXT,
    before_json TEXT,
    after_json TEXT,
    device TEXT NOT NULL DEFAULT 'till'
  );
  CREATE INDEX idx_audit_at ON audit_log(at);
  CREATE INDEX idx_audit_action ON audit_log(action_key);

  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  `,
];

export function migrate(db: Db): { from: number; to: number } {
  db.exec('PRAGMA foreign_keys = ON');
  const row = db.get<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  if (from > MIGRATIONS.length) {
    throw new Error(
      `This database was created by a newer version of the app (schema ${from}). Please update the app.`,
    );
  }
  for (let v = from; v < MIGRATIONS.length; v++) {
    db.tx(() => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return { from, to: MIGRATIONS.length };
}
