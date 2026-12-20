# Clothing Store POS — Architecture

Status: **draft for owner approval** (Phase 0). No code is written until this is approved.

---

## 1. Overview

An offline-first Windows desktop POS for a single clothing store, in English and Arabic.
The store PC holds all data, runs the till, talks to the scanner, receipt printer and cash drawer,
and serves a secure phone dashboard.

```
┌───────────────────────────── Store PC (Windows) ─────────────────────────────┐
│                                                                               │
│  Electron app                                                                 │
│  ┌──────────────────────┐   typed IPC   ┌──────────────────────────────────┐ │
│  │ Renderer (React UI)  │ ◄───────────► │ Main process                      │ │
│  │ checkout, inventory, │               │  • services (all business rules)  │ │
│  │ reports, settings    │               │  • permission guard               │ │
│  └──────────────────────┘               │  • SQLite (better-sqlite3, WAL)   │ │
│                                         │  • hardware: printer, drawer      │ │
│                                         │  • backup scheduler               │ │
│                                         │  • Fastify server (phone API+PWA) │ │
│                                         └───────────────┬──────────────────┘ │
│   USB scanner ─► keyboard input ─► renderer             │                    │
│   Receipt printer / cash drawer ◄── ESC/POS ◄── main     │                    │
│   USB drive ◄── encrypted backups ◄── main               │                    │
└──────────────────────────────────────────────────────────┼────────────────────┘
                                                           │ Tailscale / Cloudflare Tunnel (HTTPS)
                                                           ▼
                                                 Owner's phone (PWA dashboard)
```

## 2. Technology stack

| Area | Choice | Why |
|---|---|---|
| Shell | Electron (latest LTS) | Desktop app with USB/printer/file access on Windows |
| UI | React 18 + TypeScript + Vite | Fast, typed, large ecosystem |
| Styling | Tailwind CSS + CSS variables (design tokens) | Themes and custom colors switch at runtime |
| Components | Radix UI primitives + own component library | Accessible, fully restylable |
| State | Zustand (UI state) + TanStack Query (data over IPC) | Simple and cache-aware |
| Database | SQLite via better-sqlite3, WAL mode | Local, fast, crash-safe, single file to back up |
| Migrations | Versioned SQL files run at startup | Safe upgrades |
| Validation | Zod schemas shared by UI and main | One source of truth for inputs |
| i18n | i18next, ICU messages, CSS logical properties | Full English/Arabic with RTL |
| Charts | Apache ECharts | Good RTL and Arabic support |
| PDF | HTML templates → Electron `printToPDF` | Correct Arabic shaping |
| Excel/CSV | ExcelJS | .xlsx export/import |
| Printing | ESC/POS encoder + raster rendering (canvas → bitmap) | Arabic prints on any thermal printer |
| Barcodes | JsBarcode / bwip-js | Code 128, EAN-13, QR |
| Passwords/codes | argon2id | Secure hashing of codes |
| Server | Fastify (in main process) | Phone dashboard API + PWA |
| Remote | Tailscale (default) or Cloudflare Tunnel | No router ports opened |
| 2FA | TOTP (otplib) | Remote login protection |
| Backups | Encrypted zip (AES-256) of DB snapshot + assets | External-drive and local backups |
| Tests | Vitest (unit), Playwright (end-to-end) | Covers rules and full flows |
| Packaging | electron-builder (NSIS installer) | Windows installer, optional auto-start |

## 3. Folder structure

```
pos/
├─ ARCHITECTURE.md
├─ package.json
├─ electron-builder.yml
├─ src/
│  ├─ main/                      # Electron main process (trusted)
│  │  ├─ index.ts                # app start, windows, single-instance lock
│  │  ├─ ipc/                    # typed IPC handlers, one file per module
│  │  ├─ db/
│  │  │  ├─ connection.ts        # WAL, foreign keys, busy timeout
│  │  │  ├─ migrations/          # 001_init.sql, 002_…sql
│  │  │  └─ repositories/        # SQL per table group
│  │  ├─ services/               # ALL business rules live here
│  │  │  ├─ auth.service.ts      # codes, sessions, lockout, modes
│  │  │  ├─ permission.service.ts
│  │  │  ├─ sale.service.ts
│  │  │  ├─ refund.service.ts
│  │  │  ├─ inventory.service.ts
│  │  │  ├─ stock.service.ts     # the ONLY way quantities change
│  │  │  ├─ count.service.ts     # stock counts & variance
│  │  │  ├─ expense.service.ts
│  │  │  ├─ shift.service.ts
│  │  │  ├─ report.service.ts
│  │  │  ├─ display.service.ts   # privacy-view scaling (display only)
│  │  │  ├─ audit.service.ts
│  │  │  ├─ backup.service.ts
│  │  │  └─ settings.service.ts
│  │  ├─ hardware/
│  │  │  ├─ printer/             # escpos encoder, raster renderer, transports (USB/IP/driver)
│  │  │  ├─ drawer.ts
│  │  │  └─ drives.ts            # USB drive detection
│  │  ├─ pdf/                    # report & receipt HTML templates → PDF
│  │  ├─ server/                 # Fastify: auth, routes, websocket live feed
│  │  └─ security/               # hashing, encryption, TOTP
│  ├─ preload/                   # exposes the typed IPC API only
│  ├─ renderer/                  # React UI (untrusted)
│  │  ├─ app/                    # routing, layout, providers
│  │  ├─ screens/                # Login, Checkout, Inventory, Reports, …
│  │  ├─ components/             # design-system components
│  │  ├─ icons/clothing/         # original SVG clothing icon set
│  │  ├─ hooks/                  # useScanner, usePermission, …
│  │  ├─ i18n/                   # en.json, ar.json
│  │  └─ theme/                  # tokens, built-in themes
│  ├─ mobile/                    # PWA phone dashboard (React, built separately)
│  └─ shared/                    # types, Zod schemas, money helpers, permission keys
├─ tests/
│  ├─ unit/
│  └─ e2e/
├─ scripts/seed-demo.ts          # realistic demo store data
└─ docs/                         # user manual EN/AR, admin quick-start, hardware guide
```

## 4. Core rules

1. **Money** is stored as integers in fils (1 JOD = 1000 fils). All math goes through `shared/money.ts`. There are no floats.
2. **Quantities** change only through `stock.service` → a `stock_movements` row. `product_variants.qty_on_hand` is a cached total that is rebuilt and verified during audits.
3. **Every write** runs in one transaction and records an `audit_log` row (actor, approver, action, entity, before/after JSON).
4. **Permissions** are checked in the main process for every IPC call and API route. The UI only hides controls for convenience.
5. **Sales are never edited or deleted.** Corrections are voids, refunds or exchanges that reference the original.
6. **Privacy view** is applied only in `display.service` when results are sent to the screen. It never touches stored data, receipts, Z reports, tax figures, or exports, and exports are disabled in that mode.
7. **Offline-first.** Selling never depends on the internet.

## 5. Data model

All tables have `id` (integer PK), `created_at` and `updated_at` (UTC ISO). Names in two languages are stored as `name_en` and `name_ar`.

### Store & settings
- **settings**: `key`, `value_json`. Covers store name/address/phone/tax no., currency, decimals, tax mode, language defaults, idle lock, etc.
- **themes**: `name`, `tokens_json`, `is_builtin`, `is_active`
- **assets**: `kind` (logo, logo_mono, receipt_image), `path`, `sha256`

### People & access
- **roles**: `name`, `is_builtin`, `is_admin`
- **permissions**: `role_id`, `action_key`, `level` (`allowed` | `approval` | `denied`)
- **users**: `name`, `role_id`, `code_hash`, `language`, `commission_pct`, `is_active`, `failed_attempts`, `locked_until`
- **special_codes**: no longer used (emptied by migration 10). The hidden summary account lives in settings (`_internal.summary_account`: username, salted hash, enabled).
- **users.username**: sign-in name (unique, case-insensitive). Everyone signs in with username + PIN; approvals are `username:PIN`.
- **payroll_entries**: owner-only payroll; each row points at an expense in the `kind = 'payroll'` expense category.
- **product_variants.qty_outside** + **storage_movements** (append-only): the outside storage; bringing stock in writes a `receive` movement with `ref_type = 'outside_storage'`.
- **sessions**: `user_id`, `mode` (`normal` | `privacy` | `duress`), `started_at`, `ended_at`, `device` (`till` | `remote`)
- **remote_accounts**: `user_id`, `password_hash`, `totp_secret_enc`, `last_login_at`

### Catalog
- **categories**: `parent_id`, `name_en`, `name_ar`, `icon_key`, `color`, `sort_order`, `is_active`
- **products**: `category_id`, `name_en`, `name_ar`, `type`, `brand`, `supplier_id`, `photo_path`, `notes`, `is_active`
- **product_variants**: `product_id`, `size`, `color`, `barcode` (unique), `sku`, `cost_fils` (weighted avg), `price_fils`, `qty_on_hand`, `reorder_level`, `is_active`
- **size_presets**: `name`, `values_json`
- **suppliers**: `name`, `phone`, `notes`
- **quick_buttons**: `label_en`, `label_ar`, `amount_fils`, `category_id`, `color`, `sort_order`

### Stock
- **purchases**: `supplier_id`, `reference`, `received_at`, `user_id`, `total_cost_fils`, `notes`
- **purchase_lines**: `purchase_id`, `variant_id`, `qty`, `unit_cost_fils`
- **stock_movements**: `variant_id`, `qty_change` (+/−), `reason` (`sale` | `return` | `receive` | `adjust` | `count` | `damaged` | `lost`), `ref_type`, `ref_id`, `unit_cost_fils`, `user_id`, `approver_id`
- **stock_counts**: `scope` (`full` | `category`), `category_id`, `status` (`open` | `review` | `applied` | `cancelled`), `started_by`, `approved_by`
- **stock_count_lines**: `count_id`, `variant_id`, `expected_qty`, `counted_qty`, `variance_qty`, `variance_cost_fils`

### Sales
- **shifts**: `opened_by`, `opening_cash_fils`, `opened_at`, `closed_by`, `closed_at`, `expected_cash_fils`, `counted_cash_fils`, `difference_fils`
- **sales**: `receipt_no` (unique, sequential), `shift_id`, `user_id` (rep), `customer_id`, `status` (`completed` | `held` | `voided`), `subtotal_fils`, `discount_fils`, `tax_fils`, `total_fils`, `cost_total_fils`, `notes`
- **sale_items**: `sale_id`, `variant_id` (null for quick sale), `quick_button_id`, `category_id`, `description`, `qty`, `unit_price_fils`, `unit_cost_fils`, `discount_fils`, `tax_fils`, `line_total_fils`, `price_override_by`
- **payments**: `sale_id`, `method` (`cash` | `card` | custom), `amount_fils`, `tendered_fils`, `change_fils`
- **refunds**: `original_sale_id`, `user_id`, `approver_id`, `reason`, `total_fils`, `method`
- **refund_items**: `refund_id`, `sale_item_id`, `qty`, `amount_fils`, `restock` (bool)
- **exchanges**: `refund_id`, `new_sale_id`
- **cash_movements**: `shift_id`, `kind` (`pay_out` | `pay_in` | `cash_back` | `no_sale_open`), `amount_fils`, `reason`, `user_id`, `approver_id`
- **customers**: `name`, `phone`, `notes`

### Expenses
- **expense_categories**: `name_en`, `name_ar`, `icon`, `active`, `sort_order` (ten defaults: rent, salaries, bills…)
- **expenses**: `category_id`, `amount_fils`, `paid_on` (local day), `method` (`till` | `cash` | `card` | `bank` | `cliq`),
  `payee`, `note`, `cash_movement_id` (set when paid from the till: the same cash is a pay-out on the open shift),
  `created_by`, `approver_id`, soft delete (`deleted_at`, `deleted_by`, `delete_reason`)

### Reports
- Computed on demand from sales, refunds, payments and expenses; nothing is stored. Days follow the shop's
  local calendar; the database keeps UTC. In privacy view every figure is scaled in the main process before it
  reaches the screen, and exports are blocked.
- Exports (PDF on A4, Excel .xlsx written without libraries, CSV with a byte-order mark for Arabic) go through a
  Save dialog and are logged.

### Backups
- One `.hfbackup` file: `HFPOSBK1` | manifest length | manifest JSON (date, store, schema, how to open) | payload.
  The payload is a zip of `pos.db` (taken with `VACUUM INTO`, safe while running) and the logo; with a password
  it is AES-256-GCM encrypted (key from scrypt), the manifest's visible fields bound in as associated data.
- The key lives in internal settings (never sent to the screen), so this computer opens its own backups;
  elsewhere the password is asked. Restoring checks the whole file, the database's integrity and schema
  version, saves a `before_restore` backup, then swaps `pos.db` (keeping the old one beside it) and restarts.
- Files are written to `*.partial` and renamed; copies on the drive are read back after writing.

### Phone access
- `RemoteServer` (main process) serves `phone.html` and `/api` over HTTPS on the LAN (port 8443 by default),
  using a self-signed ECDSA certificate made on first use (`remote/cert.ts`, no libraries).
- Pairing: a one-time link (QR, `shared/qr.ts`) valid 10 minutes gives the phone a random device key in a
  Secure, HttpOnly, SameSite=Strict cookie; only its SHA-256 is stored (`remote_devices`), revocable.
- Each phone gets its own `Api` instance (own sign-in and lockout, `device: 'remote'`); only methods in
  `PHONE_METHODS` pass, only for sessions allowed `remote.view`; wrong codes from all phones together pause
  phone sign-in and raise an alert. Requests must come from the page itself (Origin + `X-HFPOS` header).

### Printing, backups, audit
- **receipt_templates**: `name`, `kind` (`sale` | `refund` | `shift`), `paper_width_mm`, `blocks_json`, `is_default`
- **printers**: `name`, `transport` (`usb` | `network` | `driver`), `address`, `paper_width_mm`, `mode` (`raster` | `text`), `is_default`
- **backups**: `target` (`local` | `drive`), `path`, `size_bytes`, `sha256`, `verified`, `created_by`
- **audit_log** (append-only, enforced by trigger): `at`, `user_id`, `approver_id`, `session_mode`, `action_key`, `entity`, `entity_id`, `before_json`, `after_json`, `device`

Indexes cover `sales(created_at)`, `sale_items(variant_id)`, `stock_movements(variant_id, created_at)`, `product_variants(barcode)` and `audit_log(at)`, so reports stay fast past 50,000+ sales.

## 6. Permission actions

Each role is set to **Allowed / Needs approval / Not allowed** for each action. The Admin role always has full access.

| Group | Actions |
|---|---|
| Sales | `sale.create`, `sale.hold`, `sale.void_line`, `sale.void_sale`, `sale.discount_line`, `sale.discount_cart`, `sale.discount_over_limit`, `sale.price_override`, `sale.quick_button`, `sale.attach_customer`, `sale.reprint_receipt` |
| Refunds & cash | `refund.create`, `exchange.create`, `cash.back`, `cash.pay_out`, `cash.pay_in`, `cash.open_drawer_no_sale`, `shift.open`, `shift.x_report`, `shift.close_z` |
| Inventory | `category.manage`, `product.create`, `product.edit`, `product.edit_cost`, `product.edit_price`, `product.delete`, `stock.receive`, `stock.adjust`, `stock.count_start`, `stock.count_apply`, `barcode.print_labels`, `inventory.import`, `inventory.export` |
| Reports | `report.view_sales_totals`, `report.view_profit`, `report.view_by_rep`, `report.view_inventory_value`, `report.export_pdf`, `report.export_excel`, `report.view_discrepancies`, `audit.view` |
| Expenses | `expense.create`, `expense.edit`, `expense.delete`, `expense.manage_categories` |
| Users | `user.manage`, `role.manage`, `permission.edit`, `special_codes.manage` |
| Settings | `settings.store`, `settings.tax`, `settings.receipt`, `settings.theme`, `settings.quick_buttons`, `settings.language` |
| Hardware | `hardware.configure`, `hardware.test_print` |
| Backup | `backup.run`, `backup.configure`, `backup.restore` |
| Remote | `remote.configure`, `remote.view`, `remote.actions` |

Default for the Sales Rep role: sales and holds are allowed; refunds, cash back, totals, voids, price changes, and everything in inventory/settings need approval or are not allowed.

## 7. Session modes

| Mode | Entered with | Behavior |
|---|---|---|
| Normal | User's own code | Permissions per role |
| Summary view | Hidden account (username + password set by the owner) | Its own screen only: sales and expenses for a period at 30%, scaled in the main process; no payroll, items, cost, checks, exports or printing. Every other API method is refused. Not logged, not in staff lists. |
| (Duress) | Removed | Removed in the December update; old alerts stay readable in Checks. |

## 8. Screens

1. **Login**: code pad, language switch, logo.
2. **Checkout**: category tiles and product grid, search, cart, quantity controls, quick sale buttons, discounts, hold/resume, payment (cash/card/split), change, return/exchange entry.
3. **Approval dialog**: shown over any screen when an action needs an admin code.
4. **Shift**: open/close, X/Z reports, cash count.
5. **Inventory**: categories (with icon picker), products and variants, barcode labels, receive stock, import/export, low stock.
6. **Stock count**: count session, scan-to-count, variance review, apply.
7. **Expenses**: list, add, categories, recurring.
8. **Reports**: preset/custom range, summary cards, charts, tables, export PDF/Excel/CSV.
9. **Discrepancies**: negative stock, unreconciled items, rep anomalies.
10. **Audit log**: filterable, read-only.
11. **Settings**: store info, tax, currency, users, roles and permission matrix, summary account, quick buttons, receipt designer, printers and scanner test, themes and logo, language, backups and restore, remote access.
12. **Phone dashboard (PWA)**: today, reps, cash, stock alerts, security alerts, reports with PDF.

## 9. Hardware

- **Scanner (keyboard mode):** a global key listener on checkout treats ≥ 6 characters arriving < 30 ms apart and ending in Enter as a scan. A focus guard stops scans from typing into other fields.
- **Receipt printer:** templates render to HTML, then to a bitmap at the paper width (576 px for 80 mm, 384 px for 58 mm), then to ESC/POS raster commands. Transports are USB (node-usb), network (TCP 9100) and the Windows driver.
- **Cash drawer:** ESC/POS pulse command through the printer, sent on cash payment or when `cash.open_drawer_no_sale` is allowed or approved.

## 10. Phone access & security

- Fastify listens on the LAN with HTTPS (self-signed cert, pinned by QR pairing).
- Remote access goes through Tailscale (recommended) or Cloudflare Tunnel, with a setup wizard. Router ports are never opened.
- Remote login uses a password and TOTP. Sessions expire after inactivity. Login attempts are rate-limited and logged.
- Read-only by default. Live updates come over WebSocket.

## 11. Backups

- **Local:** daily automatic snapshot (SQLite online backup API), kept for 30 days by default.
- **External drive:** "Back up now", plus optional auto-backup when the chosen drive is plugged in (matched by volume ID).
- **Contents:** DB snapshot, settings, logo and assets, receipt templates, exported reports.
- **Protection:** AES-256 encryption with the admin backup password; SHA-256 verification after writing.
- **Restore:** admin-only wizard that previews the date, size and record counts, and takes a safety backup before restoring.

## 12. Build phases

| Phase | Scope |
|---|---|
| 0 | This document, approved |
| 1 | Foundation: project, DB and migrations, users, codes, roles, permission matrix, special codes, login, settings shell, i18n + RTL, themes, logo |
| 2 | Inventory: categories, clothing icons, products and variants, barcodes and labels, receiving, import/export |
| 3 | Checkout: cart, scanner, quick buttons, discounts, payments, hold, returns/exchanges, approvals, shifts |
| 4 | Printing: ESC/POS, raster Arabic, receipt designer, cash drawer |
| 5 | Reports & expenses, PDF/Excel/CSV |
| 6 | Stock counts, discrepancy checks, audit log viewer |
| 7 | Backups & restore |
| 8 | Phone dashboard & remote access |
| 9 | Polish: accessibility/UX review, performance, installer, manuals |

After each phase: tests pass, code review, a summary with test steps, then owner approval.

## 13. Owner decisions

1. **Tax:** prices are tax-inclusive, and no tax line is shown to customers by default. The owner pays tax quarterly. The app includes a **quarterly sales report** (net sales per quarter, refunds deducted) to help with filing. A tax rate setting exists but defaults to off/0 and can be turned on later without code changes.
2. **Payment methods:** cash, card, CliQ and e-wallets, plus split payments. The method list is editable in Settings.
3. **Printer:** model to be confirmed. Settings offers **80 mm or 58 mm** paper and USB, network or Windows-driver connection, with a test print.
4. **Quick sale buttons:** 0.5 / 1 / 1.5 / 2 / 2.5 / 3 / 5 / 10 JD, editable by the Admin.
5. **Returns:** allowed within **3 days** of the sale (editable). Returns after that need admin approval. Refund method is configurable: cash, the original payment method, or store credit.
6. **Sizes:** all size systems ship as presets: letters (XS–5XL), waist (26–50), EU/US/UK clothing, kids (0–3 months up to 14 years), shoes (EU 16–48), and one-size. The Admin can add custom presets.
