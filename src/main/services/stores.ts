// Two shops in one program: Hosam Fashion and Assaf Sport, each with its own database file.
// Nothing here reads one shop's data from the other; this only sets up and identifies a shop.
import { randomInt } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { ACTIONS, OWNER_ONLY_ACTIONS, type ActionKey, type Level } from '../../shared/permissions.ts';
import type { Language } from '../../shared/types.ts';
import { STORES, type StoreId } from '../../shared/stores.ts';
import { AppError, invalid } from './errors.ts';
import { runSetup } from './setup.ts';
import { getInternal, setInternal, updateSettings } from './settings.ts';
import { createUser } from './users.ts';
import { SYSTEM_ACTOR } from './audit.ts';

/** Marks which shop a database belongs to (once); an older Hosam Fashion database has no mark yet. */
export function claimStore(db: Db, id: StoreId): void {
  const mark = getInternal<StoreId>(db, 'store_kind');
  if (mark && mark !== id) throw new AppError('conflict', `This data belongs to ${STORES[mark].nameEn}, not ${STORES[id].nameEn}.`);
  if (!mark) setInternal(db, 'store_kind', id);
}

/** The shop a database belongs to; databases from before there were two shops are Hosam Fashion's. */
export function storeOf(db: Db): StoreId {
  return getInternal<StoreId>(db, 'store_kind') ?? 'hosam';
}

/**
 * At the Assaf Sport counter nobody signs in: the till opens as the "Assaf Sport" account. It can sell
 * and look after stock; refunds, voids, reports, settings, deleting items and price changes ask for the
 * owner's PIN (approval). Payroll and the summary account belong to Hosam Fashion only.
 */
const COUNTER_ALLOWED = new Set<ActionKey>([
  // Discounts are price changes, so they need the owner PIN too.
  'sale.create', 'sale.hold', 'sale.quick_button', 'sale.attach_customer', 'sale.void_line',
  'sale.reprint_receipt', 'cash.pay_in', 'shift.open', 'shift.x_report', 'shift.close_z',
  'inventory.view', 'category.manage', 'product.create', 'product.edit', 'stock.receive', 'stock.count_start',
  'barcode.print_labels', 'inventory.export', 'expense.create', 'hardware.test_print',
]);

export function counterLevel(action: ActionKey): Level {
  if (OWNER_ONLY_ACTIONS.has(action)) return 'denied';
  return COUNTER_ALLOWED.has(action) ? 'allowed' : 'approval';
}

export interface CounterSetupInput {
  storeName: string;
  storeNameAr: string;
  phone: string;
  language: Language;
  /** The owner's PIN, typed to allow refunds, voids, reports, settings and price changes. */
  ownerCode: string;
}

/** First run of Assaf Sport: the shop, its owner (username "owner"), and the counter account the till opens as. */
export function setupCounterStore(db: Db, input: CounterSetupInput): void {
  // All or nothing: a half-finished setup would leave a shop with no counter account.
  db.tx(() => setupCounterStoreInner(db, input));
}

function setupCounterStoreInner(db: Db, input: CounterSetupInput): void {
  runSetup(db, {
    storeName: String(input.storeName ?? '').trim() || STORES.assaf.nameEn,
    storeNameAr: String(input.storeNameAr ?? '').trim() || STORES.assaf.nameAr,
    phone: String(input.phone ?? ''),
    language: input.language,
    adminName: input.language === 'ar' ? 'المالك' : 'Owner',
    adminUsername: 'owner',
    adminCode: input.ownerCode,
  });
  db.tx(() => {
    db.run(
      "INSERT INTO roles (key, name_en, name_ar, is_builtin, is_admin) VALUES ('counter', 'Counter', 'الكاشير', 1, 0)",
    );
    const role = db.get<{ id: number }>("SELECT id FROM roles WHERE key = 'counter'")!;
    for (const a of ACTIONS) {
      db.run('INSERT OR REPLACE INTO permissions (role_id, action_key, level) VALUES (?, ?, ?)', role.id, a.key, counterLevel(a.key));
    }
    // Nobody types this PIN: the counter account is opened by the till itself. It's random so it can't be guessed.
    const counterId = createUser(db, SYSTEM_ACTOR, {
      name: input.language === 'ar' ? STORES.assaf.nameAr : STORES.assaf.nameEn,
      username: 'counter',
      roleId: role.id,
      language: input.language,
      commissionBp: 0,
      code: String(randomInt(10_000_000, 99_999_999)),
    });
    setInternal(db, 'counter_user', counterId);
    // Its own theme, and its own phone access port so both shops' phones can work at once.
    updateSettings(db, SYSTEM_ACTOR, 'appearance', { themeId: 'assaf', accent: null });
  });
}

export function counterUserId(db: Db): number {
  const id = getInternal<number>(db, 'counter_user');
  if (!id) throw new AppError('conflict', 'This shop has no counter account.');
  return id;
}

export function checkOwnerCode(code: unknown): string {
  const c = String(code ?? '');
  if (!/^\d{4,8}$/.test(c)) throw invalid('The owner PIN must be 4 to 8 digits.');
  return c;
}
