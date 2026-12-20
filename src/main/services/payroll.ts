// Payroll: only the owner records and sees it. Each payment is also an expense in the "Payroll"
// expense category, so it counts in expenses and net profit, while the details stay here.
import type { Db } from '../db/db.ts';
import { EXPENSE_METHODS, type Day, type ExpenseMethod } from '../../shared/reports.ts';
import type { PayrollEntry, PayrollInput } from '../../shared/payroll.ts';
import { type Actor } from './audit.ts';
import { AppError, invalid } from './errors.ts';
import { deleteExpense, payrollCategoryId, saveExpense } from './expenses.ts';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

interface Row {
  id: number;
  user_id: number;
  name: string;
  period: string;
  amount_fils: number;
  method: ExpenseMethod;
  note: string;
  paid_on: string;
  expense_id: number;
  created_at: string;
}

const SELECT = `
  SELECT p.id, p.user_id, u.name, p.period, p.amount_fils, p.method, p.note, e.paid_on, p.expense_id, p.created_at
    FROM payroll_entries p
    JOIN users u ON u.id = p.user_id
    JOIN expenses e ON e.id = p.expense_id
   WHERE e.deleted_at IS NULL`;

const toEntry = (r: Row): PayrollEntry => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  period: r.period,
  amountFils: r.amount_fils,
  method: r.method,
  note: r.note,
  paidOn: r.paid_on,
  createdAt: r.created_at,
});

/** Staff who can be paid: everyone on the staff list (active first). */
export function payrollPeople(db: Db): { id: number; name: string; isActive: boolean }[] {
  return db
    .all<{ id: number; name: string; is_active: number }>('SELECT id, name, is_active FROM users ORDER BY is_active DESC, name')
    .map((u) => ({ id: u.id, name: u.name, isActive: u.is_active === 1 }));
}

export function listPayroll(db: Db, period?: string | null): PayrollEntry[] {
  if (period && !PERIOD.test(period)) throw invalid('Choose a month.');
  const rows = period
    ? db.all<Row>(`${SELECT} AND p.period = ? ORDER BY e.paid_on DESC, p.id DESC`, period)
    : db.all<Row>(`${SELECT} ORDER BY e.paid_on DESC, p.id DESC LIMIT 500`);
  return rows.map(toEntry);
}

export function addPayroll(db: Db, actor: Actor, input: PayrollInput, today: Day): PayrollEntry {
  const userId = Number(input.userId);
  const amountFils = Number(input.amountFils);
  const period = String(input.period ?? '');
  const method = input.method;
  const note = String(input.note ?? '').trim().slice(0, 300);
  if (!PERIOD.test(period)) throw invalid('Choose the month this pay is for.');
  if (!(EXPENSE_METHODS as readonly string[]).includes(method)) throw invalid('Choose how it was paid.');
  return db.tx(() => {
    const person = db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', userId);
    if (!person) throw invalid('Choose who was paid.');
    const expense = saveExpense(
      db,
      actor,
      { categoryId: payrollCategoryId(db), amountFils, paidOn: input.paidOn || today, method, payee: person.name, note: `${period}${note ? ` · ${note}` : ''}` },
      today,
      { payroll: true },
    );
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO payroll_entries (user_id, period, amount_fils, method, note, expense_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      userId,
      period,
      expense.amountFils,
      method,
      note,
      expense.id,
      actor.userId,
    );
    return toEntry(db.get<Row>(`${SELECT} AND p.id = ?`, id)!);
  });
}

export function deletePayroll(db: Db, actor: Actor, id: number, reason: string): void {
  db.tx(() => {
    const row = db.get<Row>(`${SELECT} AND p.id = ?`, id);
    if (!row) throw new AppError('not_found', 'Payment not found.');
    deleteExpense(db, actor, row.expense_id, reason, { payroll: true });
  });
}
