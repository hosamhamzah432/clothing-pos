import type { Db } from '../db/db.ts';
import { invalid } from './errors.ts';
import { expenseTotals } from './expenses.ts';
import type { SummaryViewData } from '../../shared/reports.ts';
import { PAYMENT_METHODS, type PaymentMethod } from '../../shared/sales.ts';
import {
  MAX_REPORT_DAYS,
  addDays,
  dayOf,
  daysIn,
  isDay,
  rangeBounds,
  type CategoryRow,
  type DateRange,
  type ItemRow,
  type RepRow,
  type SalesReport,
  type SeriesPoint,
  type StockValueReport,
} from '../../shared/reports.ts';

export interface ReportAccess {
  profit: boolean;
  byRep: boolean;
}

export function checkRange(r: unknown): DateRange {
  const range = r as DateRange | null;
  if (!range || !isDay(range.from) || !isDay(range.to)) throw invalid('Choose a valid date range.');
  if (range.from > range.to) throw invalid('The start date is after the end date.');
  if (daysIn(range) > MAX_REPORT_DAYS) throw invalid('Reports can cover up to three years at a time.');
  return { from: range.from, to: range.to };
}

const TOP_ITEMS = 25;

export function salesReport(db: Db, rawRange: DateRange, access: ReportAccess, taxRateBp: number): SalesReport {
  const range = checkRange(rawRange);
  const { startIso, endIso } = rangeBounds(range);
  const granularity: SalesReport['granularity'] = daysIn(range) <= 62 ? 'day' : 'month';
  const bucketOf = (iso: string) => {
    const d = dayOf(new Date(iso));
    return granularity === 'day' ? d : d.slice(0, 7);
  };

  const sales = db.all<{
    id: number; created_at: string; rep_id: number; items_count: number; subtotal_fils: number; disc: number;
    total_fils: number; tax_fils: number; cost_total_fils: number;
  }>(
    `SELECT id, created_at, rep_id, items_count, subtotal_fils, line_discount_fils + cart_discount_fils AS disc,
            total_fils, tax_fils, cost_total_fils
       FROM sales WHERE status = 'completed' AND created_at >= ? AND created_at < ?`,
    startIso,
    endIso,
  );
  const refunds = db.all<{
    id: number; created_at: string; total_fils: number; cost_total_fils: number; method: PaymentMethod;
    rep_id: number; sale_total: number; sale_tax: number;
  }>(
    `SELECT r.id, r.created_at, r.total_fils, r.cost_total_fils, r.method, s.rep_id,
            s.total_fils AS sale_total, s.tax_fils AS sale_tax
       FROM refunds r JOIN sales s ON s.id = r.sale_id
      WHERE r.created_at >= ? AND r.created_at < ?`,
    startIso,
    endIso,
  );
  const voidedCount = db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sales WHERE status = 'voided' AND created_at >= ? AND created_at < ?",
    startIso,
    endIso,
  )!.n;

  // ---- summary
  // Prices include tax, which belongs to the tax office: profit is worked out on amounts without it.
  const refundTax = (r: { total_fils: number; sale_total: number; sale_tax: number }) =>
    r.sale_total > 0 ? Math.round((r.sale_tax * r.total_fils) / r.sale_total) : 0;
  let salesFils = 0, grossFils = 0, discountFils = 0, itemsSold = 0, taxFils = 0, cost = 0;
  for (const s of sales) {
    salesFils += s.total_fils;
    grossFils += s.subtotal_fils;
    discountFils += s.disc;
    itemsSold += s.items_count;
    taxFils += s.tax_fils;
    cost += s.cost_total_fils;
  }
  let refundsFils = 0;
  for (const r of refunds) {
    refundsFils += r.total_fils;
    cost -= r.cost_total_fils;
    // The tax given back is the sale's share of tax, in proportion to what was refunded.
    taxFils -= refundTax(r);
  }
  const netFils = salesFils - refundsFils;
  const quickSalesFils = db.get<{ v: number | null }>(
    `SELECT SUM(i.line_total_fils) AS v FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND i.variant_id IS NULL AND s.created_at >= ? AND s.created_at < ?`,
    startIso,
    endIso,
  )!.v ?? 0;
  const expenseRows = access.profit ? expenseTotals(db, range.from, range.to) : null;
  const expensesFils = expenseRows ? expenseRows.reduce((a, e) => a + e.amount, 0) : null;
  const grossProfit = netFils - taxFils - cost;

  // ---- series (every day or month in the range, so gaps show as zero)
  const series = new Map<string, SeriesPoint>();
  if (granularity === 'day') {
    for (let d = range.from; d <= range.to; d = addDays(d, 1)) series.set(d, { key: d, netFils: 0, salesCount: 0, profitFils: access.profit ? 0 : null });
  } else {
    for (let d = range.from.slice(0, 7) + '-01'; d <= range.to; ) {
      const key = d.slice(0, 7);
      series.set(key, { key, netFils: 0, salesCount: 0, profitFils: access.profit ? 0 : null });
      const [y, m] = key.split('-').map(Number);
      d = dayOf(new Date(y, m, 1));
    }
  }
  for (const s of sales) {
    const p = series.get(bucketOf(s.created_at));
    if (!p) continue;
    p.netFils += s.total_fils;
    p.salesCount += 1;
    if (p.profitFils !== null) p.profitFils += s.total_fils - s.tax_fils - s.cost_total_fils;
  }
  for (const r of refunds) {
    const p = series.get(bucketOf(r.created_at));
    if (!p) continue;
    p.netFils -= r.total_fils;
    if (p.profitFils !== null) p.profitFils -= r.total_fils - refundTax(r) - r.cost_total_fils;
  }

  // ---- hours
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, salesFils: 0, salesCount: 0 }));
  for (const s of sales) {
    const h = hours[new Date(s.created_at).getHours()];
    h.salesFils += s.total_fils;
    h.salesCount += 1;
  }

  // ---- payment methods
  const pay = db.all<{ method: PaymentMethod; amount: number; n: number }>(
    `SELECT p.method, SUM(p.amount_fils) AS amount, COUNT(*) AS n FROM payments p JOIN sales s ON s.id = p.sale_id
      WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ? GROUP BY p.method`,
    startIso,
    endIso,
  );
  const byMethod = PAYMENT_METHODS.map((method) => ({
    method,
    salesFils: pay.find((p) => p.method === method)?.amount ?? 0,
    count: pay.find((p) => p.method === method)?.n ?? 0,
    refundsFils: refunds.filter((r) => r.method === method).reduce((a, r) => a + r.total_fils, 0),
  })).filter((m) => m.salesFils || m.refundsFils);

  // ---- staff
  let byRep: RepRow[] | null = null;
  if (access.byRep) {
    const reps = new Map<number, RepRow>();
    const names = new Map(db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]));
    const rep = (id: number) => {
      let r = reps.get(id);
      if (!r) reps.set(id, (r = { userId: id, name: names.get(id) ?? '?', salesCount: 0, itemsSold: 0, netFils: 0, refundsFils: 0, avgSaleFils: 0 }));
      return r;
    };
    for (const s of sales) {
      const r = rep(s.rep_id);
      r.salesCount += 1;
      r.itemsSold += s.items_count;
      r.netFils += s.total_fils;
    }
    for (const x of refunds) {
      const r = rep(x.rep_id);
      r.refundsFils += x.total_fils;
      r.netFils -= x.total_fils;
    }
    byRep = [...reps.values()]
      .map((r) => ({ ...r, avgSaleFils: r.salesCount ? Math.round((r.netFils + r.refundsFils) / r.salesCount) : 0 }))
      .sort((a, b) => b.netFils - a.netFils);
  }

  // ---- categories and items (sold minus returned)
  const lines = db.all<{
    variant_id: number | null; quick_button_id: number | null; category_id: number | null; name_en: string; name_ar: string;
    size: string; color: string; barcode: string; qty: number; amount: number; unit_cost_fils: number;
    sale_total: number; sale_tax: number;
  }>(
    `SELECT i.variant_id, i.quick_button_id, i.category_id, i.name_en, i.name_ar, i.size, i.color, i.barcode,
            i.qty, i.line_total_fils AS amount, i.unit_cost_fils, s.total_fils AS sale_total, s.tax_fils AS sale_tax
       FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ?
     UNION ALL
     SELECT i.variant_id, i.quick_button_id, i.category_id, i.name_en, i.name_ar, i.size, i.color, i.barcode,
            -ri.qty, -ri.amount_fils, i.unit_cost_fils, s.total_fils, s.tax_fils
       FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id JOIN sale_items i ON i.id = ri.sale_item_id
       JOIN sales s ON s.id = i.sale_id
      WHERE r.created_at >= ? AND r.created_at < ?`,
    startIso,
    endIso,
    startIso,
    endIso,
  );
  const cats = new Map<number | null, CategoryRow>();
  const catInfo = new Map(
    db.all<{ id: number; name_en: string; name_ar: string; icon: string }>('SELECT id, name_en, name_ar, icon_key AS icon FROM categories').map((c) => [c.id, c]),
  );
  const items = new Map<string, ItemRow>();
  for (const l of lines) {
    const tax = l.sale_total > 0 ? Math.round((l.amount * l.sale_tax) / l.sale_total) : 0;
    const profit = l.amount - tax - l.qty * l.unit_cost_fils;
    const cid = l.category_id ?? null;
    let c = cats.get(cid);
    if (!c) {
      const info = cid === null ? undefined : catInfo.get(cid);
      c = { categoryId: cid, nameEn: info?.name_en ?? '', nameAr: info?.name_ar ?? '', icon: info?.icon ?? '', qty: 0, netFils: 0, profitFils: access.profit ? 0 : null };
      cats.set(cid, c);
    }
    c.qty += l.qty;
    c.netFils += l.amount;
    if (c.profitFils !== null) c.profitFils += profit;

    const key = l.variant_id !== null ? `v${l.variant_id}` : `q${l.quick_button_id ?? ''}:${l.name_en}`;
    let it = items.get(key);
    if (!it) {
      it = { nameEn: l.name_en, nameAr: l.name_ar, size: l.size, color: l.color, barcode: l.barcode, qty: 0, netFils: 0, profitFils: access.profit ? 0 : null };
      items.set(key, it);
    }
    it.qty += l.qty;
    it.netFils += l.amount;
    if (it.profitFils !== null) it.profitFils += profit;
  }

  return {
    range,
    granularity,
    scaled: false,
    summary: {
      salesCount: sales.length,
      itemsSold,
      grossFils,
      discountFils,
      salesFils,
      refundsCount: refunds.length,
      refundsFils,
      netFils,
      avgSaleFils: sales.length ? Math.round(salesFils / sales.length) : 0,
      voidedCount,
      taxFils,
      quickSalesFils,
      costFils: access.profit ? cost : null,
      grossProfitFils: access.profit ? grossProfit : null,
      marginBp: access.profit && netFils - taxFils > 0 ? Math.round((grossProfit * 10_000) / (netFils - taxFils)) : null,
      expensesFils,
      netProfitFils: access.profit && expensesFils !== null ? grossProfit - expensesFils : null,
    },
    series: [...series.values()],
    hours,
    byMethod,
    byRep,
    byCategory: [...cats.values()].filter((c) => c.qty || c.netFils).sort((a, b) => b.netFils - a.netFils),
    topItems: [...items.values()].filter((i) => i.qty > 0).sort((a, b) => b.netFils - a.netFils || b.qty - a.qty).slice(0, TOP_ITEMS),
    expenses: expenseRows
      ? expenseRows.map((e) => ({ categoryId: e.category_id, nameEn: e.name_en, nameAr: e.name_ar, icon: e.icon, amountFils: e.amount, count: e.n }))
      : null,
    taxRateBp,
  };
}

export function stockValueReport(db: Db): StockValueReport {
  const rows = db.all<{ category_id: number | null; name_en: string | null; name_ar: string | null; icon: string | null; items: number; units: number; cost: number; retail: number; neg: number; o_units: number; o_cost: number; o_retail: number }>(
    `SELECT p.category_id, c.name_en, c.name_ar, c.icon_key AS icon,
            COUNT(DISTINCT p.id) AS items,
            SUM(MAX(v.qty_on_hand, 0)) AS units,
            SUM(MAX(v.qty_on_hand, 0) * v.cost_fils) AS cost,
            SUM(MAX(v.qty_on_hand, 0) * v.price_fils) AS retail,
            SUM(v.qty_on_hand < 0) AS neg,
            SUM(v.qty_outside) AS o_units,
            SUM(v.qty_outside * v.cost_fils) AS o_cost,
            SUM(v.qty_outside * v.price_fils) AS o_retail
       FROM product_variants v JOIN products p ON p.id = v.product_id
       LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.is_active = 1 AND v.is_active = 1
      GROUP BY p.category_id
      ORDER BY cost DESC`,
  );
  const out = rows.map((r) => ({
    categoryId: r.category_id,
    nameEn: r.name_en ?? '',
    nameAr: r.name_ar ?? '',
    icon: r.icon ?? '',
    items: r.items,
    units: r.units ?? 0,
    costFils: r.cost ?? 0,
    retailFils: r.retail ?? 0,
    outsideUnits: r.o_units ?? 0,
    outsideCostFils: r.o_cost ?? 0,
    outsideRetailFils: r.o_retail ?? 0,
  }));
  return {
    scaled: false,
    rows: out,
    totals: out.reduce(
      (t, r) => ({
        items: t.items + r.items, units: t.units + r.units, costFils: t.costFils + r.costFils, retailFils: t.retailFils + r.retailFils,
        outsideUnits: t.outsideUnits + r.outsideUnits, outsideCostFils: t.outsideCostFils + r.outsideCostFils, outsideRetailFils: t.outsideRetailFils + r.outsideRetailFils,
      }),
      { items: 0, units: 0, costFils: 0, retailFils: 0, outsideUnits: 0, outsideCostFils: 0, outsideRetailFils: 0 },
    ),
    negativeCount: rows.reduce((a, r) => a + (r.neg ?? 0), 0),
  };
}

// ---- privacy view ---------------------------------------------------------

/** Amounts and counts to scale. Ratios (margin, averages, tax rate) and ids stay as they are. */
const SCALED_KEY = /Fils$|Count$|^qty$|^count$|^units$|^items$|^itemsSold$/;
const KEEP = new Set(['avgSaleFils', 'taxRateBp', 'marginBp']);

function scaleDeep(v: unknown, pct: number, key = ''): unknown {
  if (typeof v === 'number') {
    if (!SCALED_KEY.test(key) || KEEP.has(key)) return v;
    const scaled = Math.round((v * pct) / 100);
    // A count that was there stays there: one sale must not turn into "no sales".
    return !key.endsWith('Fils') && v > 0 && scaled === 0 ? 1 : scaled;
  }
  if (Array.isArray(v)) return v.map((x) => scaleDeep(x, pct, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scaleDeep(x, pct, k)]));
  return v;
}

/** In privacy view the screen gets figures already scaled down, so the real ones never leave this process. */
export function scaleForPrivacy<T extends { scaled: boolean }>(report: T, pct: number): T {
  return { ...(scaleDeep(report, pct) as T), scaled: true };
}

/**
 * The hidden summary view: sales and expenses only, already reduced to `pct`% here so the real figures
 * never reach the screen. No counts (they would give the real size away), items, cost or payroll.
 */
export function summaryView(db: Db, range: DateRange, pct: number, taxRateBp: number): SummaryViewData {
  const report = salesReport(db, range, { profit: false, byRep: false }, taxRateBp);
  const scale = (f: number) => Math.round((f * pct) / 100);
  const expenses = expenseTotals(db, report.range.from, report.range.to, { withoutPayroll: true }).map((e) => ({
    nameEn: e.name_en,
    nameAr: e.name_ar,
    icon: e.icon,
    amountFils: scale(e.amount),
  }));
  return {
    range: report.range,
    granularity: report.granularity,
    salesFils: scale(report.summary.salesFils),
    refundsFils: scale(report.summary.refundsFils),
    netFils: scale(report.summary.netFils),
    expensesFils: expenses.reduce((a, e) => a + e.amountFils, 0),
    series: report.series.map((p) => ({ key: p.key, netFils: scale(p.netFils) })),
    expenses,
  };
}
