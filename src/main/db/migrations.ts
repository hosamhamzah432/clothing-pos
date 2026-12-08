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
  // 2 — inventory: categories, items and their sizes/colors, suppliers, stock receiving, stock movements
  `
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES categories(id),
    name_en TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    icon_key TEXT NOT NULL DEFAULT 'tshirt',
    color TEXT NOT NULL DEFAULT '#23408E',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${TS},
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE suppliers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${TS},
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE size_presets (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    values_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    name_en TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '',
    supplier_id INTEGER REFERENCES suppliers(id),
    notes TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${TS},
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );
  CREATE INDEX idx_products_category ON products(category_id);

  CREATE TABLE product_variants (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    size TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    barcode TEXT NOT NULL UNIQUE,
    cost_fils INTEGER NOT NULL DEFAULT 0 CHECK (cost_fils >= 0),
    price_fils INTEGER NOT NULL DEFAULT 0 CHECK (price_fils >= 0),
    qty_on_hand INTEGER NOT NULL DEFAULT 0,
    reorder_level INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${TS},
    updated_at TEXT NOT NULL DEFAULT ${TS}
  );
  CREATE INDEX idx_variants_product ON product_variants(product_id);

  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY,
    supplier_id INTEGER REFERENCES suppliers(id),
    reference TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    user_id INTEGER NOT NULL REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    total_cost_fils INTEGER NOT NULL,
    received_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE purchase_lines (
    id INTEGER PRIMARY KEY,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    variant_id INTEGER NOT NULL REFERENCES product_variants(id),
    qty INTEGER NOT NULL CHECK (qty > 0),
    unit_cost_fils INTEGER NOT NULL CHECK (unit_cost_fils >= 0)
  );

  CREATE TABLE stock_movements (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT ${TS},
    variant_id INTEGER NOT NULL REFERENCES product_variants(id),
    qty_change INTEGER NOT NULL CHECK (qty_change <> 0),
    reason TEXT NOT NULL CHECK (reason IN ('sale','return','receive','adjust','count','damaged','lost','import','opening')),
    ref_type TEXT,
    ref_id INTEGER,
    unit_cost_fils INTEGER NOT NULL DEFAULT 0,
    qty_after INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    user_id INTEGER REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id)
  );
  CREATE INDEX idx_movements_variant ON stock_movements(variant_id, at);
  CREATE INDEX idx_movements_at ON stock_movements(at);

  CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON stock_movements
  BEGIN SELECT RAISE(ABORT, 'stock_movements is append-only'); END;
  CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements
  BEGIN SELECT RAISE(ABORT, 'stock_movements is append-only'); END;
  `,
  // 3 — stock counts (inventory audits)
  `
  CREATE TABLE stock_counts (
    id INTEGER PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('full','category')),
    category_id INTEGER REFERENCES categories(id),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','applied','cancelled')),
    note TEXT NOT NULL DEFAULT '',
    started_by INTEGER NOT NULL REFERENCES users(id),
    started_at TEXT NOT NULL DEFAULT ${TS},
    closed_by INTEGER REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    closed_at TEXT,
    uncounted_as_zero INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX idx_one_open_count ON stock_counts(status) WHERE status = 'open';

  CREATE TABLE stock_count_lines (
    id INTEGER PRIMARY KEY,
    count_id INTEGER NOT NULL REFERENCES stock_counts(id),
    variant_id INTEGER NOT NULL REFERENCES product_variants(id),
    expected_qty INTEGER NOT NULL,
    counted_qty INTEGER,
    unit_cost_fils INTEGER NOT NULL DEFAULT 0,
    counted_at TEXT,
    counted_by INTEGER REFERENCES users(id),
    UNIQUE (count_id, variant_id)
  );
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
