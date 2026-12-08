import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { PaymentMethod, ShiftReport } from '../../shared/sales.ts';
import { PAYMENT_METHODS } from '../../shared/sales.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';

export interface OpenShift {
  id: number;
  openedAt: string;
  openedBy: string;
  openingCashFils: number;
}

export function currentShift(db: Db): OpenShift | null {
  const s = db.get<{ id: number; opened_at: string; name: string; opening_cash_fils: number }>(
    'SELECT s.id, s.opened_at, u.name, s.opening_cash_fils FROM shifts s JOIN users u ON u.id = s.opened_by WHERE s.closed_at IS NULL',
  );
  return s ? { id: s.id, openedAt: s.opened_at, openedBy: s.name, openingCashFils: s.opening_cash_fils } : null;
}

export function requireOpenShift(db: Db): OpenShift {
  const s = currentShift(db);
  if (!s) throw new AppError('conflict', 'Open the shift first.');
  return s;
}

function money(v: unknown, label: string): number {
  if (!Number.isSafeInteger(v) || (v as number) < 0) throw invalid(`${label} must be 0 or more.`);
  return v as number;
}

export function openShift(db: Db, actor: Actor, openingCashFils: number): OpenShift {
  const cash = money(openingCashFils, 'Starting cash');
  return db.tx(() => {
    if (currentShift(db)) throw new AppError('conflict', 'A shift is already open.');
    const { lastInsertRowid: id } = db.run('INSERT INTO shifts (opened_by, opening_cash_fils) VALUES (?, ?)', actor.userId, cash);
    audit(db, actor, { action: 'shift.open', entity: 'shift', entityId: id, after: { openingCashFils: cash } });
    return currentShift(db)!;
  });
}

export type CashKind = 'pay_in' | 'pay_out' | 'cash_back' | 'no_sale';

export function recordCashMovement(db: Db, actor: Actor, kind: CashKind, amountFils: number, reason: string): number {
  if (!['pay_in', 'pay_out', 'cash_back', 'no_sale'].includes(kind)) throw invalid('Unknown cash action.');
  const amount = kind === 'no_sale' ? 0 : money(amountFils, 'Amount');
  if (kind !== 'no_sale' && amount === 0) throw invalid('Enter an amount.');
  return db.tx(() => {
    const shift = requireOpenShift(db);
    if (kind === 'pay_out' || kind === 'cash_back') {
      const report = shiftReport(db, shift.id);
      if (amount > report.expectedCashFils) throw new AppError('conflict', 'There is not that much cash in the drawer.');
    }
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO cash_movements (shift_id, kind, amount_fils, reason, user_id, approver_id) VALUES (?, ?, ?, ?, ?, ?)',
      shift.id,
      kind,
      amount,
      String(reason ?? '').trim().slice(0, 200),
      actor.userId,
      actor.approverId ?? null,
    );
    audit(db, actor, { action: `cash.${kind}`, entity: 'cash_movement', entityId: id, after: { amountFils: amount, reason } });
    return Number(id);
  });
}

export function shiftReport(db: Db, shiftId: number): ShiftReport {
  const s = db.get<{
    id: number; opened_at: string; opened_name: string; closed_at: string | null; closed_name: string | null;
    opening_cash_fils: number; counted_cash_fils: number | null;
  }>(
    `SELECT s.*, o.name AS opened_name, c.name AS closed_name
       FROM shifts s JOIN users o ON o.id = s.opened_by LEFT JOIN users c ON c.id = s.closed_by WHERE s.id = ?`,
    shiftId,
  );
  if (!s) throw new AppError('not_found', 'Shift not found.');
  const sales = db.get<{ n: number; items: number | null; gross: number | null; disc: number | null; total: number | null; tax: number | null }>(
    `SELECT COUNT(*) AS n, SUM(items_count) AS items, SUM(subtotal_fils) AS gross,
            SUM(line_discount_fils + cart_discount_fils) AS disc, SUM(total_fils) AS total, SUM(tax_fils) AS tax
       FROM sales WHERE shift_id = ? AND status = 'completed'`,
    shiftId,
  )!;
  const voided = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sales WHERE shift_id = ? AND status = 'voided'", shiftId)!.n;
  const refunds = db.get<{ n: number; total: number | null }>('SELECT COUNT(*) AS n, SUM(total_fils) AS total FROM refunds WHERE shift_id = ?', shiftId)!;
  const pay = db.all<{ method: PaymentMethod; amount: number }>(
    `SELECT p.method, SUM(p.amount_fils) AS amount FROM payments p JOIN sales x ON x.id = p.sale_id
      WHERE p.shift_id = ? AND x.status = 'completed' GROUP BY p.method`,
    shiftId,
  );
  const ref = db.all<{ method: PaymentMethod; amount: number }>('SELECT method, SUM(total_fils) AS amount FROM refunds WHERE shift_id = ? GROUP BY method', shiftId);
  const cash = db.all<{ kind: CashKind; amount: number; n: number }>(
    'SELECT kind, SUM(amount_fils) AS amount, COUNT(*) AS n FROM cash_movements WHERE shift_id = ? GROUP BY kind',
    shiftId,
  );
  const cashOf = (k: CashKind) => cash.find((c) => c.kind === k);
  const byMethod = PAYMENT_METHODS.map((m) => ({
    method: m,
    salesFils: pay.find((p) => p.method === m)?.amount ?? 0,
    refundsFils: ref.find((r) => r.method === m)?.amount ?? 0,
  })).filter((m) => m.salesFils || m.refundsFils);
  const cashSales = pay.find((p) => p.method === 'cash')?.amount ?? 0;
  const cashRefunds = ref.find((r) => r.method === 'cash')?.amount ?? 0;
  const payIn = cashOf('pay_in')?.amount ?? 0;
  const payOut = cashOf('pay_out')?.amount ?? 0;
  const cashBack = cashOf('cash_back')?.amount ?? 0;
  const expected = s.opening_cash_fils + cashSales - cashRefunds + payIn - payOut - cashBack;
  return {
    shiftId: s.id,
    openedAt: s.opened_at,
    openedBy: s.opened_name,
    closedAt: s.closed_at,
    closedBy: s.closed_name,
    openingCashFils: s.opening_cash_fils,
    salesCount: sales.n,
    itemsSold: sales.items ?? 0,
    grossFils: sales.gross ?? 0,
    discountFils: sales.disc ?? 0,
    salesTotalFils: sales.total ?? 0,
    refundsCount: refunds.n,
    refundsTotalFils: refunds.total ?? 0,
    netFils: (sales.total ?? 0) - (refunds.total ?? 0),
    taxFils: sales.tax ?? 0,
    voidedCount: voided,
    byMethod,
    cashSalesFils: cashSales,
    cashRefundsFils: cashRefunds,
    payInFils: payIn,
    payOutFils: payOut,
    cashBackFils: cashBack,
    noSaleCount: cashOf('no_sale')?.n ?? 0,
    expectedCashFils: expected,
    countedCashFils: s.counted_cash_fils,
    differenceFils: s.counted_cash_fils === null ? null : s.counted_cash_fils - expected,
  };
}

export function closeShift(db: Db, actor: Actor, countedCashFils: number, note: string): ShiftReport {
  const counted = money(countedCashFils, 'Counted cash');
  return db.tx(() => {
    const shift = requireOpenShift(db);
    const expected = shiftReport(db, shift.id).expectedCashFils;
    db.run(
      `UPDATE shifts SET closed_by = ?, approver_id = ?, closed_at = ${NOW_SQL}, expected_cash_fils = ?, counted_cash_fils = ?, note = ? WHERE id = ?`,
      actor.userId,
      actor.approverId ?? null,
      expected,
      counted,
      String(note ?? '').trim().slice(0, 300),
      shift.id,
    );
    audit(db, actor, { action: 'shift.close', entity: 'shift', entityId: shift.id, after: { expectedCashFils: expected, countedCashFils: counted, differenceFils: counted - expected } });
    return shiftReport(db, shift.id);
  });
}

export function listShifts(db: Db, limit = 30): { id: number; openedAt: string; closedAt: string | null; openedBy: string }[] {
  return db
    .all<{ id: number; opened_at: string; closed_at: string | null; name: string }>(
      'SELECT s.id, s.opened_at, s.closed_at, u.name FROM shifts s JOIN users u ON u.id = s.opened_by ORDER BY s.id DESC LIMIT ?',
      limit,
    )
    .map((r) => ({ id: r.id, openedAt: r.opened_at, closedAt: r.closed_at, openedBy: r.name }));
}
