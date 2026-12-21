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
  // 4 — selling: shifts, sales, payments, returns, store credit, cash movements, held sales, quick buttons
  `
  CREATE TABLE shifts (
    id INTEGER PRIMARY KEY,
    opened_by INTEGER NOT NULL REFERENCES users(id),
    opened_at TEXT NOT NULL DEFAULT ${TS},
    opening_cash_fils INTEGER NOT NULL CHECK (opening_cash_fils >= 0),
    closed_by INTEGER REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    closed_at TEXT,
    expected_cash_fils INTEGER,
    counted_cash_fils INTEGER,
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX idx_one_open_shift ON shifts((closed_at IS NULL)) WHERE closed_at IS NULL;

  CREATE TABLE quick_buttons (
    id INTEGER PRIMARY KEY,
    label_en TEXT NOT NULL,
    label_ar TEXT NOT NULL,
    amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
    category_id INTEGER REFERENCES categories(id),
    color TEXT NOT NULL DEFAULT '#23408E',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE sales (
    id INTEGER PRIMARY KEY,
    receipt_no INTEGER NOT NULL UNIQUE,
    shift_id INTEGER NOT NULL REFERENCES shifts(id),
    cashier_id INTEGER NOT NULL REFERENCES users(id),
    rep_id INTEGER NOT NULL REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    customer_name TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','voided')),
    items_count INTEGER NOT NULL,
    subtotal_fils INTEGER NOT NULL,
    line_discount_fils INTEGER NOT NULL DEFAULT 0,
    cart_discount_fils INTEGER NOT NULL DEFAULT 0,
    total_fils INTEGER NOT NULL,
    tax_fils INTEGER NOT NULL DEFAULT 0,
    cost_total_fils INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ${TS},
    voided_at TEXT,
    voided_by INTEGER REFERENCES users(id),
    void_approver_id INTEGER REFERENCES users(id)
  );
  CREATE INDEX idx_sales_created ON sales(created_at);
  CREATE INDEX idx_sales_shift ON sales(shift_id);
  CREATE INDEX idx_sales_rep ON sales(rep_id, created_at);

  CREATE TABLE sale_items (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id),
    variant_id INTEGER REFERENCES product_variants(id),
    quick_button_id INTEGER REFERENCES quick_buttons(id),
    category_id INTEGER REFERENCES categories(id),
    name_en TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    size TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    barcode TEXT NOT NULL DEFAULT '',
    qty INTEGER NOT NULL CHECK (qty > 0),
    list_price_fils INTEGER NOT NULL,
    unit_price_fils INTEGER NOT NULL,
    line_discount_fils INTEGER NOT NULL DEFAULT 0,
    cart_discount_fils INTEGER NOT NULL DEFAULT 0,
    line_total_fils INTEGER NOT NULL,
    unit_cost_fils INTEGER NOT NULL DEFAULT 0,
    returned_qty INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
  CREATE INDEX idx_sale_items_variant ON sale_items(variant_id);

  CREATE TABLE credit_notes (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
    balance_fils INTEGER NOT NULL CHECK (balance_fils >= 0),
    customer_name TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE payments (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id),
    shift_id INTEGER NOT NULL REFERENCES shifts(id),
    method TEXT NOT NULL,
    amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
    tendered_fils INTEGER NOT NULL DEFAULT 0,
    change_fils INTEGER NOT NULL DEFAULT 0,
    credit_note_id INTEGER REFERENCES credit_notes(id),
    reference TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_payments_sale ON payments(sale_id);
  CREATE INDEX idx_payments_shift ON payments(shift_id);

  CREATE TABLE refunds (
    id INTEGER PRIMARY KEY,
    refund_no INTEGER NOT NULL UNIQUE,
    sale_id INTEGER NOT NULL REFERENCES sales(id),
    shift_id INTEGER NOT NULL REFERENCES shifts(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    method TEXT NOT NULL,
    total_fils INTEGER NOT NULL CHECK (total_fils >= 0),
    cost_total_fils INTEGER NOT NULL DEFAULT 0,
    credit_note_id INTEGER REFERENCES credit_notes(id),
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ${TS}
  );
  CREATE INDEX idx_refunds_created ON refunds(created_at);
  CREATE INDEX idx_refunds_shift ON refunds(shift_id);

  CREATE TABLE refund_items (
    id INTEGER PRIMARY KEY,
    refund_id INTEGER NOT NULL REFERENCES refunds(id),
    sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
    qty INTEGER NOT NULL CHECK (qty > 0),
    amount_fils INTEGER NOT NULL,
    restock INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE cash_movements (
    id INTEGER PRIMARY KEY,
    shift_id INTEGER NOT NULL REFERENCES shifts(id),
    kind TEXT NOT NULL CHECK (kind IN ('pay_in','pay_out','cash_back','no_sale')),
    amount_fils INTEGER NOT NULL CHECK (amount_fils >= 0),
    reason TEXT NOT NULL DEFAULT '',
    user_id INTEGER NOT NULL REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT ${TS}
  );

  CREATE TABLE held_sales (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    label TEXT NOT NULL DEFAULT '',
    cart_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${TS}
  );

  INSERT INTO quick_buttons (label_en, label_ar, amount_fils, sort_order) VALUES
    ('0.5', '0.5', 500, 1), ('1', '1', 1000, 2), ('1.5', '1.5', 1500, 3), ('2', '2', 2000, 4),
    ('2.5', '2.5', 2500, 5), ('3', '3', 3000, 6), ('5', '5', 5000, 7), ('10', '10', 10000, 8);
  `,
  // 5 — printing: how many times each receipt was printed (reprints need permission)
  `
  ALTER TABLE sales ADD COLUMN print_count INTEGER NOT NULL DEFAULT 0;
  -- Sales made before printing existed count as already printed: any print of them is a copy.
  UPDATE sales SET print_count = 1;
  `,
  // 6 — expenses (rent, salaries, bills…), kept apart from the till unless paid from it
  `
  CREATE TABLE expense_categories (
    id INTEGER PRIMARY KEY,
    name_en TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'other',
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE expenses (
    id INTEGER PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES expense_categories(id),
    amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
    paid_on TEXT NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('till','cash','card','bank','cliq')),
    payee TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    cash_movement_id INTEGER REFERENCES cash_movements(id),
    created_by INTEGER NOT NULL REFERENCES users(id),
    approver_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT ${TS},
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id),
    delete_reason TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_expenses_paid_on ON expenses(paid_on);

  INSERT INTO expense_categories (name_en, name_ar, icon, sort_order) VALUES
    ('Rent', 'الإيجار', 'rent', 1),
    ('Salaries', 'الرواتب', 'salary', 2),
    ('Electricity & water', 'الكهرباء والماء', 'power', 3),
    ('Phone & internet', 'الهاتف والإنترنت', 'phone', 4),
    ('Bags & packaging', 'الأكياس والتغليف', 'bag', 5),
    ('Repairs & upkeep', 'الصيانة', 'tools', 6),
    ('Advertising', 'الإعلان', 'megaphone', 7),
    ('Transport & delivery', 'النقل والتوصيل', 'truck', 8),
    ('Taxes & fees', 'الضرائب والرسوم', 'receipt', 9),
    ('Other', 'أخرى', 'other', 10);
  `,
  // 7 — checks: who looked at a flagged item and what they found
  `
  CREATE TABLE check_reviews (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    ref_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ${TS},
    UNIQUE (kind, ref_id)
  );
  `,
  // 8 — phones paired to see the shop (the till is the server)
  `
  CREATE TABLE remote_devices (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT ${TS},
    last_seen_at TEXT,
    last_user_id INTEGER REFERENCES users(id),
    revoked_at TEXT
  );
  `,
  // 9 — a separate PIN for signing in on a phone (a till code is never typed on a phone)
  `
  ALTER TABLE users ADD COLUMN phone_pin_hash TEXT;
  `,
  // 10 — usernames, payroll, outside storage, printer drawer/paper settings live in settings JSON
  `
  ALTER TABLE users ADD COLUMN username TEXT;
  UPDATE users SET username = lower(replace(trim(name), ' ', '.'));
  UPDATE users SET username = 'user' || id WHERE username IS NULL OR username = '';
  UPDATE users SET username = username || id
   WHERE EXISTS (SELECT 1 FROM users o WHERE o.id < users.id AND lower(o.username) = lower(users.username));
  CREATE UNIQUE INDEX idx_users_username ON users(lower(username));

  ALTER TABLE expense_categories ADD COLUMN kind TEXT NOT NULL DEFAULT '';
  INSERT INTO expense_categories (name_en, name_ar, icon, sort_order, kind) VALUES ('Payroll', 'كشف الرواتب', 'salary', 0, 'payroll');

  CREATE TABLE payroll_entries (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    period TEXT NOT NULL,
    amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
    method TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    expense_id INTEGER NOT NULL REFERENCES expenses(id),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT ${TS}
  );
  CREATE INDEX idx_payroll_period ON payroll_entries(period);

  ALTER TABLE product_variants ADD COLUMN qty_outside INTEGER NOT NULL DEFAULT 0 CHECK (qty_outside >= 0);
  CREATE TABLE storage_movements (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT ${TS},
    variant_id INTEGER NOT NULL REFERENCES product_variants(id),
    qty_change INTEGER NOT NULL CHECK (qty_change <> 0),
    reason TEXT NOT NULL CHECK (reason IN ('add','bring_in','adjust')),
    qty_after INTEGER NOT NULL,
    unit_cost_fils INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    user_id INTEGER REFERENCES users(id)
  );
  CREATE INDEX idx_storage_moves_variant ON storage_movements(variant_id, at);
  CREATE TRIGGER storage_movements_no_update BEFORE UPDATE ON storage_movements
  BEGIN SELECT RAISE(ABORT, 'storage_movements is append-only'); END;
  CREATE TRIGGER storage_movements_no_delete BEFORE DELETE ON storage_movements
  BEGIN SELECT RAISE(ABORT, 'storage_movements is append-only'); END;

  DELETE FROM special_codes;
  `,
  // 11 — indexes for the receipts list, items sold and item details
  `
  CREATE INDEX IF NOT EXISTS idx_refunds_sale ON refunds(sale_id);
  CREATE INDEX IF NOT EXISTS idx_refund_items_sale_item ON refund_items(sale_item_id);
  CREATE INDEX IF NOT EXISTS idx_refund_items_refund ON refund_items(refund_id);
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
