// Turns a report into a printable page (PDF) and into tables (Excel, CSV), in English or Arabic.
import { dayOf, type SalesReport, type StockValueReport } from './reports.ts';
import type { ChecksReport, Flag } from './checks.ts';
import type { ItemsSold } from './history.ts';
import { formatMoney, localizeDigits, type CurrencyFormat, type Digits } from './money.ts';
import type { Language } from './types.ts';

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface DocContext {
  t: Translate;
  language: Language;
  digits: Digits;
  currency: CurrencyFormat;
  storeName: string;
  /** When the document was made, already formatted. */
  printedAt: string;
}

export type TableCell = string | number | null | { money: number } | { pct: number } | { int: number };

export interface Table {
  title: string;
  columns: string[];
  /** Columns that hold numbers (aligned to the end). */
  numeric: boolean[];
  rows: TableCell[][];
  /** Optional last row, shown bold. */
  total?: TableCell[];
  widths?: number[];
}

function categoryName(c: { nameEn: string; nameAr: string }, ctx: DocContext): string {
  const name = ctx.language === 'ar' ? c.nameAr || c.nameEn : c.nameEn || c.nameAr;
  return name || ctx.t('rpt.uncategorized');
}

export function formatDay(day: string, ctx: Pick<DocContext, 'language' | 'digits'>, withWeekday = false): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  const locale = ctx.language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  const opts: Intl.DateTimeFormatOptions = d
    ? { day: 'numeric', month: 'short', year: 'numeric', ...(withWeekday ? { weekday: 'short' } : {}) }
    : { month: 'long', year: 'numeric' };
  return localizeDigits(new Intl.DateTimeFormat(locale, opts).format(date), ctx.digits);
}

/** Chart axis labels in whole currency units, with decimals when the gridlines are closer than one unit. */
export function axisLabel(fils: number, step: number, digits: Digits): string {
  const decimals = step >= 1000 ? 0 : step >= 100 ? 1 : step >= 10 ? 2 : 3;
  const v = Math.abs(fils) < 0.5 ? 0 : fils / 1000;
  return localizeDigits(v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }), digits);
}

/** A month's name without the year (YYYY-MM), for chart labels. */
export function formatMonthName(month: string, ctx: Pick<DocContext, 'language' | 'digits'>): string {
  const [y, m] = month.split('-').map(Number);
  const locale = ctx.language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { month: ctx.language === 'ar' ? 'long' : 'short' }).format(new Date(y, m - 1, 1));
}

export function formatRange(r: { from: string; to: string }, ctx: Pick<DocContext, 'language' | 'digits'>): string {
  return r.from === r.to ? formatDay(r.from, ctx, true) : `${formatDay(r.from, ctx)} – ${formatDay(r.to, ctx)}`;
}

/** Every table in a sales report, in reading order. Sections the session may not see are left out. */
export function salesTables(rep: SalesReport, ctx: DocContext): Table[] {
  const { t } = ctx;
  const s = rep.summary;
  const profit = s.grossProfitFils !== null;
  const tables: Table[] = [];

  const summaryRows: TableCell[][] = [
    [t('rpt.netSales'), { money: s.netFils }],
    [t('rpt.salesCount'), { int: s.salesCount }],
    [t('rpt.avgSale'), { money: s.avgSaleFils }],
    [t('rpt.itemsSold'), { int: s.itemsSold }],
    [t('rpt.gross'), { money: s.grossFils }],
    [t('rpt.discounts'), { money: s.discountFils }],
    [t('rpt.paidSales'), { money: s.salesFils }],
    [t('rpt.refunds'), { money: s.refundsFils }],
    [t('rpt.refundsCount'), { int: s.refundsCount }],
    [t('rpt.voided'), { int: s.voidedCount }],
  ];
  if (s.taxFils || rep.taxRateBp) {
    summaryRows.push([t('rpt.tax'), { money: s.taxFils }], [t('rpt.netOfTax'), { money: s.netFils - s.taxFils }]);
  }
  if (profit) {
    summaryRows.push(
      [t('rpt.cost'), { money: s.costFils ?? 0 }],
      [t('rpt.grossProfit'), { money: s.grossProfitFils ?? 0 }],
      [t('rpt.margin'), s.marginBp === null ? null : { pct: s.marginBp / 10_000 }],
      [t('rpt.expenses'), { money: s.expensesFils ?? 0 }],
      [t('rpt.netProfit'), { money: s.netProfitFils ?? 0 }],
    );
  }
  tables.push({ title: t('rpt.summary'), columns: [t('rpt.figure'), t('rpt.amount')], numeric: [false, true], rows: summaryRows, widths: [34, 18] });

  const byDay = rep.granularity === 'day';
  tables.push({
    title: byDay ? t('rpt.byDay') : t('rpt.byMonth'),
    columns: [byDay ? t('rpt.date') : t('rpt.month'), t('rpt.salesCount'), t('rpt.netSales'), ...(profit ? [t('rpt.profit')] : [])],
    numeric: [false, true, true, true],
    rows: rep.series.map((p) => [formatDay(byDay ? p.key : `${p.key}-00`, ctx, byDay), { int: p.salesCount }, { money: p.netFils }, ...(profit ? [{ money: p.profitFils ?? 0 }] : [])]),
    total: [t('rpt.total'), { int: s.salesCount }, { money: s.netFils }, ...(profit ? [{ money: s.grossProfitFils ?? 0 }] : [])],
    widths: [24, 10, 16, 16],
  });

  if (rep.byMethod.length) {
    tables.push({
      title: t('rpt.byMethod'),
      columns: [t('rpt.method'), t('rpt.count'), t('rpt.received'), t('rpt.returned'), t('rpt.net')],
      numeric: [false, true, true, true, true],
      rows: rep.byMethod.map((m) => [t(`pay.method.${m.method}`), { int: m.count }, { money: m.salesFils }, { money: m.refundsFils }, { money: m.salesFils - m.refundsFils }]),
      widths: [20, 10, 16, 16, 16],
    });
  }

  if (rep.byRep && rep.byRep.length) {
    tables.push({
      title: t('rpt.byRep'),
      columns: [t('rpt.rep'), t('rpt.salesCount'), t('rpt.itemsSold'), t('rpt.returned'), t('rpt.avgSale'), t('rpt.netSales')],
      numeric: [false, true, true, true, true, true],
      rows: rep.byRep.map((r) => [r.name, { int: r.salesCount }, { int: r.itemsSold }, { money: r.refundsFils }, { money: r.avgSaleFils }, { money: r.netFils }]),
      widths: [22, 10, 10, 14, 14, 16],
    });
  }

  if (rep.byCategory.length) {
    tables.push({
      title: t('rpt.byCategory'),
      columns: [t('rpt.category'), t('rpt.qty'), t('rpt.netSales'), ...(profit ? [t('rpt.profit')] : [])],
      numeric: [false, true, true, true],
      rows: rep.byCategory.map((c) => [categoryName(c, ctx), { int: c.qty }, { money: c.netFils }, ...(profit ? [{ money: c.profitFils ?? 0 }] : [])]),
      widths: [26, 10, 16, 16],
    });
  }

  if (rep.topItems.length) {
    tables.push({
      title: t('rpt.topItems'),
      columns: [t('rpt.item'), t('rpt.size'), t('rpt.color'), t('rpt.qty'), t('rpt.netSales'), ...(profit ? [t('rpt.profit')] : [])],
      numeric: [false, false, false, true, true, true],
      rows: rep.topItems.map((i) => [
        (ctx.language === 'ar' ? i.nameAr || i.nameEn : i.nameEn || i.nameAr),
        i.size,
        i.color,
        { int: i.qty },
        { money: i.netFils },
        ...(profit ? [{ money: i.profitFils ?? 0 }] : []),
      ]),
      widths: [30, 8, 12, 8, 16, 16],
    });
  }

  if (rep.expenses && rep.expenses.length) {
    tables.push({
      title: t('rpt.expensesByCat'),
      columns: [t('rpt.category'), t('rpt.count'), t('rpt.amount')],
      numeric: [false, true, true],
      rows: rep.expenses.map((e) => [categoryName(e, ctx), { int: e.count }, { money: e.amountFils }]),
      total: [t('rpt.total'), { int: rep.expenses.reduce((a, e) => a + e.count, 0) }, { money: s.expensesFils ?? 0 }],
      widths: [28, 10, 16],
    });
  }

  return tables;
}

export function stockTables(rep: StockValueReport, ctx: DocContext): Table[] {
  const { t } = ctx;
  return [
    {
      title: t('rpt.stockValue'),
      columns: [t('rpt.category'), t('rpt.items'), t('rpt.units'), t('rpt.costValue'), t('rpt.retailValue')],
      numeric: [false, true, true, true, true],
      rows: rep.rows.map((r) => [categoryName(r, ctx), { int: r.items }, { int: r.units }, { money: r.costFils }, { money: r.retailFils }]),
      total: [t('rpt.total'), { int: rep.totals.items }, { int: rep.totals.units }, { money: rep.totals.costFils }, { money: rep.totals.retailFils }],
      widths: [26, 10, 10, 16, 16],
    },
    // The outside storage is listed on its own, then the shop and storage together.
    ...(rep.totals.outsideUnits > 0
      ? [
          {
            title: t('st.title'),
            columns: [t('rpt.category'), t('rpt.units'), t('rpt.costValue'), t('rpt.retailValue')],
            numeric: [false, true, true, true],
            rows: rep.rows.filter((r) => r.outsideUnits > 0).map((r) => [categoryName(r, ctx), { int: r.outsideUnits }, { money: r.outsideCostFils }, { money: r.outsideRetailFils }] as TableCell[]),
            total: [t('rpt.total'), { int: rep.totals.outsideUnits }, { money: rep.totals.outsideCostFils }, { money: rep.totals.outsideRetailFils }] as TableCell[],
            widths: [26, 10, 16, 16],
          },
          {
            title: t('st.valueAll'),
            columns: [t('st.where'), t('rpt.units'), t('rpt.costValue'), t('rpt.retailValue')],
            numeric: [false, true, true, true],
            rows: [
              [t('st.store'), { int: rep.totals.units }, { money: rep.totals.costFils }, { money: rep.totals.retailFils }],
              [t('st.outside'), { int: rep.totals.outsideUnits }, { money: rep.totals.outsideCostFils }, { money: rep.totals.outsideRetailFils }],
            ] as TableCell[][],
            total: [t('rpt.total'), { int: rep.totals.units + rep.totals.outsideUnits }, { money: rep.totals.costFils + rep.totals.outsideCostFils }, { money: rep.totals.retailFils + rep.totals.outsideRetailFils }] as TableCell[],
            widths: [26, 10, 16, 16],
          },
        ]
      : []),
  ];
}

// ---- formatting -----------------------------------------------------------

export function cellText(c: TableCell, ctx: DocContext): string {
  if (c === null) return '';
  if (typeof c === 'string') return c;
  if (typeof c === 'number') return localizeDigits(String(c), ctx.digits);
  if ('money' in c) return formatMoney(c.money, ctx.currency, { language: ctx.language, digits: ctx.digits });
  if ('pct' in c) return localizeDigits(`${(c.pct * 100).toFixed(1)}%`, ctx.digits);
  return localizeDigits(c.int.toLocaleString('en-US'), ctx.digits);
}

/** Plain values for CSV/Excel: money in whole currency units so the sheet can add them up. */
export function cellValue(c: TableCell): string | number | null {
  if (c === null || typeof c === 'string' || typeof c === 'number') return c;
  if ('money' in c) return c.money / 1000;
  if ('pct' in c) return Math.round(c.pct * 10_000) / 10_000;
  return c.int;
}

export function tablesToCsvRows(title: string, period: string, tables: Table[]): (string | number | null)[][] {
  const rows: (string | number | null)[][] = [[title], [period], []];
  for (const tb of tables) {
    rows.push([tb.title], tb.columns);
    for (const r of tb.rows) rows.push(r.map(cellValue));
    if (tb.total) rows.push(tb.total.map(cellValue));
    rows.push([]);
  }
  return rows;
}

// ---- printable page -------------------------------------------------------

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function barChart(values: { label: string; value: number }[], ctx: DocContext, accent: string): string {
  if (!values.length) return '';
  const W = 680, H = 150, padT = 8, padB = 18;
  const max = Math.max(1, ...values.map((v) => v.value));
  const min = Math.min(0, ...values.map((v) => v.value));
  const span = max - min;
  const y = (v: number) => padT + ((max - v) / span) * (H - padT - padB);
  const slot = W / values.length;
  const bw = Math.max(1, Math.min(28, slot - 2));
  const every = Math.ceil(values.length / 12);
  const rtl = ctx.language === 'ar';
  const bars = values
    .map((v, i) => {
      const xi = rtl ? values.length - 1 - i : i;
      const x = xi * slot + (slot - bw) / 2;
      const top = Math.min(y(v.value), y(0));
      const h = Math.max(v.value === 0 ? 0 : 1, Math.abs(y(v.value) - y(0)));
      const label = i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 4}" text-anchor="middle">${escHtml(v.label)}</text>` : '';
      return `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(3, bw / 3).toFixed(1)}" fill="${v.value < 0 ? '#B42318' : accent}"/>${label}`;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="#C9CED6" stroke-width="1"/>${bars}</svg>`;
}

function tableHtml(tb: Table, ctx: DocContext): string {
  const head = tb.columns.map((c, i) => `<th class="${tb.numeric[i] ? 'n' : ''}">${escHtml(c)}</th>`).join('');
  const row = (r: TableCell[], cls = '') =>
    `<tr class="${cls}">${r.map((c, i) => `<td class="${tb.numeric[i] ? 'n' : ''}">${escHtml(cellText(c, ctx))}</td>`).join('')}</tr>`;
  return `<section><h2>${escHtml(tb.title)}</h2><table class="${tb.columns.length <= 2 ? 'narrow' : ''}"><thead><tr>${head}</tr></thead><tbody>${tb.rows.map((r) => row(r)).join('')}${tb.total ? row(tb.total, 'total') : ''}</tbody></table></section>`;
}

export interface PageInput {
  title: string;
  period: string;
  tables: Table[];
  /** Big figures across the top. */
  headline?: { label: string; value: string }[];
  chart?: { title: string; values: { label: string; value: number }[] };
  notes?: string[];
  accent?: string;
}

export function reportPageHtml(page: PageInput, ctx: DocContext): string {
  const rtl = ctx.language === 'ar';
  const accent = page.accent ?? '#23408E';
  const kpis = page.headline?.length
    ? `<div class="kpis">${page.headline.map((k) => `<div class="kpi"><span>${escHtml(k.label)}</span><strong>${escHtml(k.value)}</strong></div>`).join('')}</div>`
    : '';
  const chart = page.chart ? `<section><h2>${escHtml(page.chart.title)}</h2>${barChart(page.chart.values, ctx, accent)}</section>` : '';
  const notes = page.notes?.length ? `<div class="notes">${page.notes.map((n) => `<p>${escHtml(n)}</p>`).join('')}</div>` : '';
  return `<!DOCTYPE html><html lang="${ctx.language}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escHtml(page.title)}</title><style>
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Segoe UI', Tahoma, 'Noto Sans Arabic', Arial, sans-serif; color: #1B2230; font-size: 10.5pt; line-height: 1.35; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; padding-bottom: 8px; border-bottom: 2px solid ${accent}; margin-bottom: 12px; }
header .store { font-size: 9pt; color: #5B6472; }
h1 { font-size: 17pt; margin: 2px 0 0; }
header .period { font-size: 11pt; font-weight: 600; text-align: end; }
header .printed { font-size: 8.5pt; color: #5B6472; text-align: end; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
.kpi { border: 1px solid #DDE1E7; border-radius: 6px; padding: 7px 9px; }
.kpi span { display: block; font-size: 8.5pt; color: #5B6472; }
.kpi strong { display: block; font-size: 13pt; margin-top: 2px; unicode-bidi: isolate; }
section { margin-bottom: 12px; break-inside: avoid; }
h2 { font-size: 11pt; margin: 0 0 5px; }
table { width: 100%; border-collapse: collapse; }
th { font-size: 8.5pt; font-weight: 600; color: #5B6472; text-align: start; border-bottom: 1px solid #C9CED6; padding: 3px 5px; }
td { padding: 3px 5px; border-bottom: 1px solid #EEF0F3; }
.n { text-align: end; white-space: nowrap; unicode-bidi: isolate; }
table.narrow { width: 62%; }
tr.total td { font-weight: 700; border-top: 1px solid #C9CED6; border-bottom: none; }
.chart text { font-size: 9px; fill: #5B6472; }
.notes { font-size: 8.5pt; color: #5B6472; }
.notes p { margin: 2px 0; }
</style></head><body>
<header><div><div class="store">${escHtml(ctx.storeName)}</div><h1>${escHtml(page.title)}</h1></div><div><div class="period">${escHtml(page.period)}</div><div class="printed">${escHtml(ctx.printedAt)}</div></div></header>
${kpis}${chart}${page.tables.map((tb) => tableHtml(tb, ctx)).join('')}${notes}
</body></html>`;
}

/** The printable sales report. */
export function salesReportPage(rep: SalesReport, ctx: DocContext, accent?: string): string {
  const { t } = ctx;
  const s = rep.summary;
  const money = (f: number) => cellText({ money: f }, ctx);
  const headline = [
    { label: t('rpt.netSales'), value: money(s.netFils) },
    { label: t('rpt.salesCount'), value: cellText({ int: s.salesCount }, ctx) },
    { label: t('rpt.avgSale'), value: money(s.avgSaleFils) },
    s.grossProfitFils !== null
      ? { label: t('rpt.grossProfit'), value: money(s.grossProfitFils) }
      : { label: t('rpt.itemsSold'), value: cellText({ int: s.itemsSold }, ctx) },
  ];
  const notes: string[] = [];
  if (s.grossProfitFils !== null && s.quickSalesFils > 0) notes.push(t('rpt.quickNote', { amount: money(s.quickSalesFils) }));
  if (s.taxFils || rep.taxRateBp) notes.push(t('rpt.taxNote'));
  const byDay = rep.granularity === 'day';
  return reportPageHtml(
    {
      title: t('rpt.title'),
      period: formatRange(rep.range, ctx),
      headline,
      chart: rep.series.length > 1
        ? {
            title: byDay ? t('rpt.byDay') : t('rpt.byMonth'),
            values: rep.series.map((p) => ({
              label: byDay ? localizeDigits(String(Number(p.key.slice(8))), ctx.digits) : formatMonthName(p.key, ctx),
              value: p.netFils,
            })),
          }
        : undefined,
      tables: salesTables(rep, ctx),
      notes,
      accent,
    },
    ctx,
  );
}

export function stockReportPage(rep: StockValueReport, ctx: DocContext, accent?: string): string {
  const { t } = ctx;
  const money = (f: number) => cellText({ money: f }, ctx);
  return reportPageHtml(
    {
      title: t('rpt.stockValue'),
      period: ctx.printedAt,
      headline: [
        { label: t('rpt.costValue'), value: money(rep.totals.costFils) },
        { label: t('rpt.retailValue'), value: money(rep.totals.retailFils) },
        { label: t('rpt.units'), value: cellText({ int: rep.totals.units }, ctx) },
        { label: t('rpt.items'), value: cellText({ int: rep.totals.items }, ctx) },
      ],
      tables: stockTables(rep, ctx),
      notes: rep.negativeCount ? [t('rpt.negativeNote', { n: rep.negativeCount })] : [],
      accent,
    },
    ctx,
  );
}

// ---- checks ---------------------------------------------------------------

/** Title and one-line description of a flagged item, in the document's language. */
export function flagText(f: Flag, ctx: Pick<DocContext, 't' | 'language' | 'digits' | 'currency'>): { title: string; text: string } {
  const { t } = ctx;
  const d = f.detail;
  const money = (fils: number) => formatMoney(Math.abs(fils), ctx.currency, { language: ctx.language, digits: ctx.digits });
  const item = String((ctx.language === 'ar' ? d.itemAr || d.itemEn : d.itemEn || d.itemAr) ?? '');
  const vars: Record<string, string | number> = {
    receipt: f.receiptNo ?? '',
    amount: f.amountFils === null ? '' : money(f.amountFils),
    shift: d.shift ?? '',
    days: d.days ?? '',
    pct: d.pct ?? '',
    copies: d.copies ?? '',
    missing: d.missing ?? 0,
    extra: d.extra ?? 0,
    units: d.units ?? '',
    attempts: d.attempts ?? '',
    item: [item, d.size, d.color].filter(Boolean).join(' '),
    reason: d.reason ? (['damaged', 'lost', 'adjust'].includes(String(d.reason)) && f.kind === 'write_off' ? t(`reason.${d.reason}`) : String(d.reason)) : '',
  };
  const key = f.kind === 'reprint' ? (d.pdf ? 'chk.d.reprintPdf' : 'chk.d.reprint') : `chk.d.${f.kind}`;
  const text = f.kind === 'no_sale' && !d.reason ? '' : t(key, vars);
  return { title: t(`chk.k.${f.kind}`), text };
}

export function checksTables(rep: ChecksReport, ctx: DocContext): Table[] {
  const { t } = ctx;
  const when = (iso: string) => formatDay(dayOf(new Date(iso)), ctx);
  const s = rep.summary;
  const tables: Table[] = [
    {
      title: t('rpt.summary'),
      columns: [t('rpt.figure'), t('rpt.amount')],
      numeric: [false, true],
      rows: [
        [t('chk.toReview'), { int: s.toReview }],
        [t('chk.highOpen'), { int: s.high }],
        [t('chk.shiftsClosed'), { int: s.shiftsClosed }],
        [t('chk.shiftsOff'), { int: s.shiftsOff }],
        [t('chk.cashDiff'), { money: s.cashDifferenceFils }],
        [t('chk.stockLoss'), { money: s.stockLossFils }],
      ],
    },
  ];
  if (rep.flags.length) {
    tables.push({
      title: t('chk.flags'),
      columns: [t('rpt.date'), t('chk.what'), t('chk.details'), t('chk.by'), t('chk.approvedBy'), t('rpt.amount'), t('chk.reviewed')],
      numeric: [false, false, false, false, false, true, false],
      rows: rep.flags.map((f) => {
        const x = flagText(f, ctx);
        return [when(f.at), x.title, x.text, f.userName ?? '', f.approverName ?? '', f.amountFils === null ? null : { money: f.amountFils }, f.review ? `${f.review.by}${f.review.note ? `: ${f.review.note}` : ''}` : ''];
      }),
      widths: [14, 24, 36, 14, 14, 14, 24],
    });
  }
  if (rep.shifts.length) {
    tables.push({
      title: t('chk.cash'),
      columns: [t('chk.closed'), t('chk.closedBy'), t('chk.expected'), t('chk.counted'), t('chk.difference')],
      numeric: [false, false, true, true, true],
      rows: rep.shifts.map((x) => [when(x.closedAt), x.closedBy, { money: x.expectedFils }, { money: x.countedFils }, { money: x.differenceFils }]),
      total: [t('rpt.total'), '', null, null, { money: s.cashDifferenceFils }],
      widths: [16, 16, 16, 16, 16],
    });
  }
  if (rep.counts.length) {
    tables.push({
      title: t('chk.counts'),
      columns: [t('chk.closed'), t('rpt.category'), t('chk.linesCounted'), t('chk.missing'), t('chk.extra'), t('chk.netValue')],
      numeric: [false, false, true, true, true, true],
      rows: rep.counts.map((c) => [when(c.closedAt), c.scope === 'full' ? t('chk.fullCount') : c.categoryName, { int: c.linesCounted }, { int: c.missingUnits }, { int: c.extraUnits }, { money: c.extraFils - c.missingFils }]),
      widths: [16, 18, 12, 10, 10, 16],
    });
  }
  const offs = rep.writeOffs.filter((w) => w.units !== 0);
  if (offs.length || rep.notRestocked.units) {
    tables.push({
      title: t('chk.writeOffs'),
      columns: [t('chk.reason'), t('rpt.units'), t('chk.valueAtCost')],
      numeric: [false, true, true],
      rows: [
        ...offs.map((w) => [t(`reason.${w.reason}`), { int: w.units }, { money: w.valueFils }] as TableCell[]),
        ...(rep.notRestocked.units ? [[t('chk.k.not_restocked'), { int: -rep.notRestocked.units }, { money: -rep.notRestocked.valueFils }] as TableCell[]] : []),
      ],
      widths: [24, 10, 16],
    });
  }
  if (rep.staff.length) {
    tables.push({
      title: t('chk.staff'),
      columns: [t('rpt.rep'), t('rpt.salesCount'), t('chk.voids'), t('rpt.refunds'), t('rpt.discounts'), t('chk.noSales'), t('chk.cashDiff')],
      numeric: [false, true, true, true, true, true, true],
      rows: rep.staff.map((x) => [x.name, { int: x.salesCount }, { int: x.voids }, { money: x.refundsFils }, { money: x.discountFils }, { int: x.noSales }, { money: x.cashDifferenceFils }]),
      widths: [18, 10, 10, 14, 14, 12, 14],
    });
  }
  return tables;
}

export function checksReportPage(rep: ChecksReport, ctx: DocContext, accent?: string): string {
  const { t } = ctx;
  const s = rep.summary;
  return reportPageHtml(
    {
      title: t('chk.title'),
      period: formatRange(rep.range, ctx),
      headline: [
        { label: t('chk.toReview'), value: cellText({ int: s.toReview }, ctx) },
        { label: t('chk.cashDiff'), value: cellText({ money: s.cashDifferenceFils }, ctx) },
        { label: t('chk.shiftsOff'), value: `${cellText({ int: s.shiftsOff }, ctx)} / ${cellText({ int: s.shiftsClosed }, ctx)}` },
        { label: t('chk.stockLoss'), value: cellText({ money: s.stockLossFils }, ctx) },
      ],
      tables: checksTables(rep, ctx),
      notes: [t('chk.toleranceNote', { amount: cellText({ money: rep.toleranceFils }, ctx) })],
      accent,
    },
    ctx,
  );
}

/** The items sold table (after the screen's search and category filter). */
export function itemsSoldTables(rep: ItemsSold, ctx: DocContext): Table[] {
  const { t } = ctx;
  const profit = rep.totals.profitFils !== null;
  const name = (r: ItemsSold['rows'][number]) => [categoryName(r, ctx), [r.size, r.color].filter(Boolean).join(' · ')].filter(Boolean).join(' — ');
  return [
    {
      title: t('hs.itemsTitle'),
      columns: [t('inv.item'), t('inv.barcode'), t('hs.sold'), t('hs.returned'), t('hs.net'), t('hs.sales'), t('hs.avgPrice'), ...(profit ? [t('rpt.cost'), t('rpt.profit')] : [])],
      numeric: [false, false, true, true, true, true, true, ...(profit ? [true, true] : [])],
      rows: rep.rows.map((r) => [
        name(r), r.barcode, { int: r.soldQty }, { int: r.returnedQty }, { int: r.netQty }, { money: r.salesFils }, { money: r.avgPriceFils },
        ...(profit ? [{ money: r.costFils ?? 0 }, { money: r.profitFils ?? 0 }] : []),
      ] as TableCell[]),
      total: [
        t('rpt.total'), '', { int: rep.totals.soldQty }, { int: rep.totals.returnedQty }, { int: rep.totals.netQty }, { money: rep.totals.salesFils }, '',
        ...(profit ? [{ money: rep.totals.costFils ?? 0 }, { money: rep.totals.profitFils ?? 0 }] : []),
      ] as TableCell[],
      widths: [34, 16, 9, 9, 9, 14, 12, ...(profit ? [13, 13] : [])],
    },
  ];
}

export function itemsSoldPage(rep: ItemsSold, ctx: DocContext, accent?: string): string {
  const { t } = ctx;
  const money = (f: number) => cellText({ money: f }, ctx);
  return reportPageHtml(
    {
      title: t('hs.itemsTitle'),
      period: formatRange(rep.range, ctx),
      headline: [
        { label: t('hs.net'), value: cellText({ int: rep.totals.netQty }, ctx) },
        { label: t('hs.sales'), value: money(rep.totals.salesFils) },
        { label: t('hs.returned'), value: cellText({ int: rep.totals.returnedQty }, ctx) },
        rep.totals.profitFils !== null ? { label: t('rpt.profit'), value: money(rep.totals.profitFils) } : { label: t('hs.lines'), value: cellText({ int: rep.rows.length }, ctx) },
      ],
      tables: itemsSoldTables(rep, ctx),
      accent,
    },
    ctx,
  );
}
