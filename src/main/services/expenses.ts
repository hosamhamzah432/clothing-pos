import type { Db } from '../db/db.ts';
import { audit, type Actor } from './audit.ts';
import { AppError, invalid } from './errors.ts';
import { currentShift, recordCashMovement } from './shifts.ts';
import {
  EXPENSE_ICONS,
  EXPENSE_METHODS,
  isDay,
  type Day,
  type Expense,
  type ExpenseCategory,
  type ExpenseInput,
  type ExpenseMethod,
} from '../../shared/reports.ts';

interface CategoryRow {
  id: number;
  name_en: string;
  name_ar: string;
  icon: string;
  active: number;
  sort_order: number;
}

const toCategory = (r: CategoryRow): ExpenseCategory => ({
  id: r.id,
  nameEn: r.name_en,
  nameAr: r.name_ar,
  icon: r.icon,
  active: r.active === 1,
  sortOrder: r.sort_order,
});

/** Expense types. The payroll one is kept out: it is only filled in from the owner's Payroll screen. */
export function listExpenseCategories(db: Db): ExpenseCategory[] {
  return db.all<CategoryRow>("SELECT * FROM expense_categories WHERE kind <> 'payroll' ORDER BY active DESC, sort_order, id").map(toCategory);
}

export function payrollCategoryId(db: Db): number {
  const r = db.get<{ id: number }>("SELECT id FROM expense_categories WHERE kind = 'payroll' ORDER BY id LIMIT 1");
  if (!r) throw new AppError('conflict', 'The payroll category is missing.');
  return r.id;
}

function isPayrollCategory(db: Db, id: number): boolean {
  return !!db.get("SELECT 1 AS x FROM expense_categories WHERE id = ? AND kind = 'payroll'", id);
}

export function saveExpenseCategory(
  db: Db,
  actor: Actor,
  input: { id?: number; nameEn: string; nameAr: string; icon: string; active?: boolean },
): ExpenseCategory {
  const nameEn = String(input.nameEn ?? '').trim().slice(0, 60);
  const nameAr = String(input.nameAr ?? '').trim().slice(0, 60);
  if (!nameEn && !nameAr) throw invalid('Enter a name.');
  const icon = (EXPENSE_ICONS as readonly string[]).includes(input.icon) ? input.icon : 'other';
  return db.tx(() => {
    if (input.id) {
      const before = db.get<CategoryRow>("SELECT * FROM expense_categories WHERE id = ? AND kind <> 'payroll'", input.id);
      if (!before) throw new AppError('not_found', 'Category not found.');
      const active = input.active === undefined ? before.active : input.active ? 1 : 0;
      db.run('UPDATE expense_categories SET name_en = ?, name_ar = ?, icon = ?, active = ? WHERE id = ?', nameEn || nameAr, nameAr || nameEn, icon, active, input.id);
      audit(db, actor, { action: 'expense.manage_categories', entity: 'expense_category', entityId: input.id, before: toCategory(before), after: { nameEn, nameAr, icon, active } });
      return toCategory(db.get<CategoryRow>('SELECT * FROM expense_categories WHERE id = ?', input.id)!);
    }
    const order = db.get<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM expense_categories')!.m ?? 0;
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO expense_categories (name_en, name_ar, icon, sort_order) VALUES (?, ?, ?, ?)',
      nameEn || nameAr,
      nameAr || nameEn,
      icon,
      order + 1,
    );
    audit(db, actor, { action: 'expense.manage_categories', entity: 'expense_category', entityId: id, after: { nameEn, nameAr, icon } });
    return toCategory(db.get<CategoryRow>('SELECT * FROM expense_categories WHERE id = ?', id)!);
  });
}

interface ExpenseRow {
  id: number;
  category_id: number;
  name_en: string;
  name_ar: string;
  icon: string;
  amount_fils: number;
  paid_on: string;
  method: ExpenseMethod;
  payee: string;
  note: string;
  shift_id: number | null;
  created_by_name: string;
  created_at: string;
  cash_movement_id: number | null;
}

const SELECT = `
  SELECT e.*, c.name_en, c.name_ar, c.icon, u.name AS created_by_name, m.shift_id
    FROM expenses e
    JOIN expense_categories c ON c.id = e.category_id
    JOIN users u ON u.id = e.created_by
    LEFT JOIN cash_movements m ON m.id = e.cash_movement_id`;

const toExpense = (r: ExpenseRow): Expense => ({
  id: r.id,
  categoryId: r.category_id,
  categoryEn: r.name_en,
  categoryAr: r.name_ar,
  icon: r.icon,
  amountFils: r.amount_fils,
  paidOn: r.paid_on,
  method: r.method,
  payee: r.payee,
  note: r.note,
  shiftId: r.shift_id,
  createdBy: r.created_by_name,
  createdAt: r.created_at,
});

/** Expenses in a range. Payroll lines (who was paid what) are left out: only the owner's Payroll screen shows them. */
export function listExpenses(db: Db, from: Day, to: Day): Expense[] {
  if (!isDay(from) || !isDay(to) || from > to) throw invalid('Choose a valid date range.');
  return db
    .all<ExpenseRow>(`${SELECT} WHERE e.deleted_at IS NULL AND c.kind <> 'payroll' AND e.paid_on BETWEEN ? AND ? ORDER BY e.paid_on DESC, e.id DESC`, from, to)
    .map(toExpense);
}

export function getExpense(db: Db, id: number): Expense {
  const r = db.get<ExpenseRow>(`${SELECT} WHERE e.id = ? AND e.deleted_at IS NULL`, id);
  if (!r) throw new AppError('not_found', 'Expense not found.');
  return toExpense(r);
}

function clean(input: ExpenseInput, today: Day): ExpenseInput {
  const amountFils = Number(input.amountFils);
  if (!Number.isSafeInteger(amountFils) || amountFils <= 0) throw invalid('Enter an amount above zero.');
  if (amountFils > 1_000_000_000) throw invalid('That amount is too large.');
  if (!isDay(input.paidOn)) throw invalid('Choose the date it was paid.');
  if (input.paidOn > today) throw invalid('The date can’t be in the future.');
  if (!(EXPENSE_METHODS as readonly string[]).includes(input.method)) throw invalid('Choose how it was paid.');
  return {
    id: input.id,
    categoryId: Number(input.categoryId),
    amountFils,
    paidOn: input.paidOn,
    method: input.method,
    payee: String(input.payee ?? '').trim().slice(0, 80),
    note: String(input.note ?? '').trim().slice(0, 300),
  };
}

/**
 * Adds or edits an expense. Paid from the till means the cash leaves the open shift's drawer,
 * so it is recorded as a pay-out there too and the drawer count stays right.
 */
export function saveExpense(db: Db, actor: Actor, raw: ExpenseInput, today: Day, opts: { payroll?: boolean } = {}): Expense {
  const input = clean(raw, today);
  return db.tx(() => {
    // Payroll is only recorded from the owner's Payroll screen, never as an ordinary expense.
    if (isPayrollCategory(db, input.categoryId) !== Boolean(opts.payroll)) throw invalid('Choose a category.');
    if (input.id && opts.payroll !== true) {
      const row = db.get<{ category_id: number }>('SELECT category_id FROM expenses WHERE id = ?', input.id);
      if (row && isPayrollCategory(db, row.category_id)) throw new AppError('not_found', 'Expense not found.');
    }
    const cat = db.get<{ id: number; active: number; name_en: string }>('SELECT id, active, name_en FROM expense_categories WHERE id = ?', input.categoryId);
    if (!cat) throw invalid('Choose a category.');

    if (input.id) {
      const before = db.get<{ id: number; amount_fils: number; method: ExpenseMethod; paid_on: string; cash_movement_id: number | null; deleted_at: string | null }>(
        'SELECT id, amount_fils, method, paid_on, cash_movement_id, deleted_at FROM expenses WHERE id = ?',
        input.id,
      );
      if (!before || before.deleted_at) throw new AppError('not_found', 'Expense not found.');
      if (before.cash_movement_id !== null) {
        // The cash already left the drawer; only the description can change.
        if (input.amountFils !== before.amount_fils || input.method !== 'till' || input.paidOn !== before.paid_on) {
          throw new AppError('conflict', tillShiftOpen(db, before.cash_movement_id)
            ? 'This was paid from the till, so its amount, date and payment can’t change. Delete it (the cash goes back on the drawer count) and add it again.'
            : 'This was paid from the till on a shift that is now closed, so its amount, date and payment can’t change.');
        }
      } else if (input.method === 'till') {
        throw invalid('Only new expenses can be paid from the till.');
      }
      const old = getExpense(db, input.id);
      db.run(
        'UPDATE expenses SET category_id = ?, amount_fils = ?, paid_on = ?, method = ?, payee = ?, note = ? WHERE id = ?',
        input.categoryId,
        input.amountFils,
        input.paidOn,
        input.method,
        input.payee,
        input.note,
        input.id,
      );
      const after = getExpense(db, input.id);
      audit(db, actor, { action: 'expense.edit', entity: 'expense', entityId: input.id, before: old, after });
      return after;
    }

    if (!cat.active) throw invalid('That category is hidden. Choose another one.');
    let movementId: number | null = null;
    if (input.method === 'till') {
      if (input.paidOn !== today) throw invalid('Cash from the till is paid today. Change the date or the payment.');
      // Payroll pay-outs don't name the person: the drawer report is seen by managers too.
      const reason = opts.payroll ? cat.name_en : `${cat.name_en}${input.payee ? ` — ${input.payee}` : ''}`;
      movementId = recordCashMovement(db, actor, 'pay_out', input.amountFils, reason);
    }
    const { lastInsertRowid: id } = db.run(
      `INSERT INTO expenses (category_id, amount_fils, paid_on, method, payee, note, cash_movement_id, created_by, approver_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.categoryId,
      input.amountFils,
      input.paidOn,
      input.method,
      input.payee,
      input.note,
      movementId,
      actor.userId,
      actor.approverId ?? null,
    );
    const created = getExpense(db, Number(id));
    // The activity log is seen by more people than the owner, so payroll entries say nothing about who or how much.
    if (opts.payroll) audit(db, actor, { action: 'payroll.add', entity: 'expense', entityId: id });
    else audit(db, actor, { action: 'expense.create', entity: 'expense', entityId: id, after: created });
    return created;
  });
}

/** Whether the shift a till pay-out came from is still the open one. */
function tillShiftOpen(db: Db, movementId: number): boolean {
  const m = db.get<{ shift_id: number }>('SELECT shift_id FROM cash_movements WHERE id = ?', movementId);
  const open = currentShift(db);
  return !!m && !!open && m.shift_id === open.id;
}

/**
 * Deleted expenses stay in the database (and the activity log) but leave every total.
 * Cash paid from the till goes back on the drawer count while its shift is open; once the
 * shift is closed its count is final, so the pay-out stays on it.
 */
export function deleteExpense(db: Db, actor: Actor, id: number, reason: string, opts: { payroll?: boolean } = {}): void {
  db.tx(() => {
    const before = getExpense(db, id);
    if (isPayrollCategory(db, before.categoryId) !== Boolean(opts.payroll)) throw new AppError('not_found', 'Expense not found.');
    const row = db.get<{ cash_movement_id: number | null }>('SELECT cash_movement_id FROM expenses WHERE id = ?', id)!;
    if (row.cash_movement_id !== null && tillShiftOpen(db, row.cash_movement_id)) {
      recordCashMovement(db, actor, 'pay_in', before.amountFils, `Expense #${id} deleted`);
    }
    db.run(
      "UPDATE expenses SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), deleted_by = ?, delete_reason = ? WHERE id = ?",
      actor.userId,
      String(reason ?? '').trim().slice(0, 200),
      id,
    );
    if (opts.payroll) audit(db, actor, { action: 'payroll.delete', entity: 'expense', entityId: id });
    else audit(db, actor, { action: 'expense.delete', entity: 'expense', entityId: id, before, after: { reason } });
  });
}

/** Expense totals by category for a range (used by the reports). */
/** Totals by category. withoutPayroll also leaves out salary-type categories (wages entered before Payroll existed). */
export function expenseTotals(db: Db, from: Day, to: Day, opts: { withoutPayroll?: boolean } = {}) {
  return db.all<{ category_id: number; name_en: string; name_ar: string; icon: string; amount: number; n: number }>(
    `SELECT c.id AS category_id, c.name_en, c.name_ar, c.icon, SUM(e.amount_fils) AS amount, COUNT(*) AS n
       FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE e.deleted_at IS NULL AND e.paid_on BETWEEN ? AND ? ${opts.withoutPayroll ? "AND c.kind <> 'payroll' AND c.icon <> 'salary'" : ''}
      GROUP BY c.id ORDER BY amount DESC`,
    from,
    to,
  );
}
