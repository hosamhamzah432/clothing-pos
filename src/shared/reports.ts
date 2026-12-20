// Reports and expenses: shared shapes and date helpers (used by the screen and the main process).
import type { PaymentMethod } from './sales.ts';

/** A day on the shop's calendar, written YYYY-MM-DD. */
export type Day = string;

export interface DateRange {
  from: Day;
  /** Inclusive. */
  to: Day;
}

export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'last_quarter'
  | 'this_year'
  | 'custom';

export const PERIOD_PRESETS: readonly Exclude<PeriodPreset, 'custom'>[] = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
];

/** Which day a week starts on: 6 = Saturday, 0 = Sunday, 1 = Monday. */
export type WeekStart = 0 | 1 | 6;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDay(s: unknown): s is Day {
  if (typeof s !== 'string') return false;
  const m = DAY_RE.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of a moment. */
export function dayOf(d: Date): Day {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight at the start of a day. */
export function startOfDay(day: Day): Date {
  const m = DAY_RE.exec(day)!;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDays(day: Day, n: number): Day {
  const d = startOfDay(day);
  d.setDate(d.getDate() + n);
  return dayOf(d);
}

/** Number of days in a range, counting both ends. */
export function daysIn(r: DateRange): number {
  return Math.round((startOfDay(r.to).getTime() - startOfDay(r.from).getTime()) / 86_400_000) + 1;
}

/** Stored times are UTC; this gives the UTC bounds [start, end) of a range of local days. */
export function rangeBounds(r: DateRange): { startIso: string; endIso: string } {
  return { startIso: startOfDay(r.from).toISOString(), endIso: startOfDay(addDays(r.to, 1)).toISOString() };
}

export function presetRange(preset: Exclude<PeriodPreset, 'custom'>, now: Date, weekStart: WeekStart): DateRange {
  const today = dayOf(now);
  const y = now.getFullYear();
  const mo = now.getMonth();
  const month = (yy: number, mm: number): DateRange => ({ from: dayOf(new Date(yy, mm, 1)), to: dayOf(new Date(yy, mm + 1, 0)) });
  const quarter = (yy: number, q: number): DateRange => ({ from: dayOf(new Date(yy, q * 3, 1)), to: dayOf(new Date(yy, q * 3 + 3, 0)) });
  const weekFrom = addDays(today, -((now.getDay() - weekStart + 7) % 7));
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const d = addDays(today, -1);
      return { from: d, to: d };
    }
    case 'this_week':
      return { from: weekFrom, to: addDays(weekFrom, 6) };
    case 'last_week':
      return { from: addDays(weekFrom, -7), to: addDays(weekFrom, -1) };
    case 'this_month':
      return month(y, mo);
    case 'last_month':
      return month(y, mo - 1);
    case 'this_quarter':
      return quarter(y, Math.floor(mo / 3));
    case 'last_quarter': {
      const q = Math.floor(mo / 3) - 1;
      return q < 0 ? quarter(y - 1, 3) : quarter(y, q);
    }
    case 'this_year':
      return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
}

/** Moves a range back or forward by its own length (whole months and quarters move by month). */
export function shiftRange(r: DateRange, dir: -1 | 1): DateRange {
  const from = startOfDay(r.from);
  const to = startOfDay(r.to);
  const wholeMonths = from.getDate() === 1 && addDays(r.to, 1).endsWith('-01');
  if (wholeMonths) {
    const months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth() + 1;
    const start = new Date(from.getFullYear(), from.getMonth() + dir * months, 1);
    return { from: dayOf(start), to: dayOf(new Date(start.getFullYear(), start.getMonth() + months, 0)) };
  }
  const n = daysIn(r);
  return { from: addDays(r.from, dir * n), to: addDays(r.to, dir * n) };
}

/** Longest range a report covers, so a typo can't freeze the till. */
export const MAX_REPORT_DAYS = 3 * 366 + 1;

// ---- Sales report ---------------------------------------------------------

export interface ReportSummary {
  salesCount: number;
  itemsSold: number;
  /** Before discounts. */
  grossFils: number;
  discountFils: number;
  /** What customers paid (after discounts), before refunds. */
  salesFils: number;
  refundsCount: number;
  refundsFils: number;
  /** salesFils − refundsFils. */
  netFils: number;
  avgSaleFils: number;
  voidedCount: number;
  /** Tax included in net sales, at the rates in force when each sale was made. */
  taxFils: number;
  /** Amount sold through quick-sale buttons (these carry no cost, so profit counts them in full). */
  quickSalesFils: number;
  // Present when the session may see profit:
  costFils: number | null;
  grossProfitFils: number | null;
  /** Basis points of net sales. */
  marginBp: number | null;
  expensesFils: number | null;
  netProfitFils: number | null;
}

export interface SeriesPoint {
  /** Day (YYYY-MM-DD) or month (YYYY-MM). */
  key: string;
  netFils: number;
  salesCount: number;
  profitFils: number | null;
}

export interface MethodRow {
  method: PaymentMethod;
  salesFils: number;
  refundsFils: number;
  count: number;
}

export interface RepRow {
  userId: number;
  name: string;
  salesCount: number;
  itemsSold: number;
  netFils: number;
  refundsFils: number;
  avgSaleFils: number;
}

export interface CategoryRow {
  categoryId: number | null;
  nameEn: string;
  nameAr: string;
  icon: string;
  qty: number;
  netFils: number;
  profitFils: number | null;
}

export interface ItemRow {
  nameEn: string;
  nameAr: string;
  size: string;
  color: string;
  barcode: string;
  qty: number;
  netFils: number;
  profitFils: number | null;
}

export interface ExpenseCategoryTotal {
  categoryId: number;
  nameEn: string;
  nameAr: string;
  icon: string;
  amountFils: number;
  count: number;
}

export interface SalesReport {
  range: DateRange;
  granularity: 'day' | 'month';
  /** True in privacy view: every figure here has already been scaled down. */
  scaled: boolean;
  summary: ReportSummary;
  series: SeriesPoint[];
  /** Sales by hour of day (0–23), before refunds: when the shop is busy. */
  hours: { hour: number; salesFils: number; salesCount: number }[];
  byMethod: MethodRow[];
  /** null when the session may not compare staff. */
  byRep: RepRow[] | null;
  byCategory: CategoryRow[];
  topItems: ItemRow[];
  /** null when the session may not see profit. */
  expenses: ExpenseCategoryTotal[] | null;
  taxRateBp: number;
}

export interface StockValueRow {
  categoryId: number | null;
  nameEn: string;
  nameAr: string;
  icon: string;
  items: number;
  units: number;
  costFils: number;
  retailFils: number;
  /** Kept in the outside storage (not in the shop). */
  outsideUnits: number;
  outsideCostFils: number;
  outsideRetailFils: number;
}

export interface StockValueReport {
  scaled: boolean;
  rows: StockValueRow[];
  totals: { items: number; units: number; costFils: number; retailFils: number; outsideUnits: number; outsideCostFils: number; outsideRetailFils: number };
  /** Variants sold out of stock (negative on hand); counted as zero in the value. */
  negativeCount: number;
}

// ---- Expenses -------------------------------------------------------------

export type ExpenseMethod = 'till' | 'cash' | 'card' | 'bank' | 'cliq';
export const EXPENSE_METHODS: readonly ExpenseMethod[] = ['till', 'cash', 'bank', 'cliq', 'card'];

export interface ExpenseCategory {
  id: number;
  nameEn: string;
  nameAr: string;
  icon: string;
  active: boolean;
  sortOrder: number;
}

export interface Expense {
  id: number;
  categoryId: number;
  categoryEn: string;
  categoryAr: string;
  icon: string;
  amountFils: number;
  paidOn: Day;
  method: ExpenseMethod;
  payee: string;
  note: string;
  /** Set when the cash came out of the till: the shift it came from. */
  shiftId: number | null;
  createdBy: string;
  createdAt: string;
}

export interface ExpenseInput {
  id?: number;
  categoryId: number;
  amountFils: number;
  paidOn: Day;
  method: ExpenseMethod;
  payee: string;
  note: string;
}

export const EXPENSE_ICONS = [
  'rent',
  'salary',
  'power',
  'phone',
  'bag',
  'tools',
  'megaphone',
  'truck',
  'receipt',
  'other',
] as const;
export type ExpenseIcon = (typeof EXPENSE_ICONS)[number];

/** What the hidden summary account sees: reduced figures only. */
export interface SummaryViewData {
  range: DateRange;
  granularity: 'day' | 'month';
  salesFils: number;
  refundsFils: number;
  netFils: number;
  expensesFils: number;
  series: { key: string; netFils: number }[];
  expenses: { nameEn: string; nameAr: string; icon: string; amountFils: number }[];
}
