import type { Db } from '../db/db.ts';
import { audit, type Actor } from './audit.ts';
import { AppError, invalid } from './errors.ts';
import { checkRange } from './reports.ts';
import { FLAG_KINDS, FLAG_SEVERITY, type ChecksReport, type CountCheck, type Flag, type FlagKind, type StaffCheck } from '../../shared/checks.ts';
import { rangeBounds, type DateRange } from '../../shared/reports.ts';

export interface ChecksOptions {
  returnDays: number;
  maxDiscountPct: number;
  toleranceFils: number;
  /** In a duress session nothing may hint that the alarm went off. */
  hideAlarms: boolean;
}

const DAY = 86_400_000;

export function checksReport(db: Db, rawRange: DateRange, opts: ChecksOptions): ChecksReport {
  const range = checkRange(rawRange);
  const { startIso, endIso } = rangeBounds(range);
  const names = new Map(db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]));
  const nameOf = (id: number | null | undefined) => (id === null || id === undefined ? null : names.get(id) ?? '?');
  const reviews = new Map(
    db
      .all<{ kind: string; ref_id: number; user_id: number; note: string; created_at: string }>('SELECT * FROM check_reviews')
      .map((r) => [`${r.kind}:${r.ref_id}`, { by: nameOf(r.user_id) ?? '?', at: r.created_at, note: r.note }]),
  );
  const flags: Flag[] = [];
  const reviewOf = (kind: FlagKind, refId: number) => reviews.get(`${reviewKey(kind)}:${refId}`) ?? null;
  const flag = (kind: FlagKind, refId: number, at: string, f: Partial<Omit<Flag, 'kind' | 'refId' | 'at' | 'severity' | 'review'>> = {}) =>
    flags.push({
      kind,
      refId,
      at,
      severity: FLAG_SEVERITY[kind],
      userName: f.userName ?? null,
      approverName: f.approverName ?? null,
      amountFils: f.amountFils ?? null,
      receiptNo: f.receiptNo ?? null,
      detail: f.detail ?? {},
      review: reviewOf(kind, refId),
    });

  // ---- cash: closed shifts
  const shiftRows = db.all<{
    id: number; opened_at: string; closed_at: string; opened_by: number; closed_by: number; approver_id: number | null;
    expected_cash_fils: number; counted_cash_fils: number; note: string;
  }>(
    `SELECT * FROM shifts WHERE closed_at IS NOT NULL AND counted_cash_fils IS NOT NULL AND expected_cash_fils IS NOT NULL
        AND closed_at >= ? AND closed_at < ? ORDER BY closed_at DESC`,
    startIso,
    endIso,
  );
  const shifts = shiftRows.map((s) => ({
    shiftId: s.id,
    openedAt: s.opened_at,
    closedAt: s.closed_at,
    openedBy: nameOf(s.opened_by) ?? '?',
    closedBy: nameOf(s.closed_by) ?? '?',
    expectedFils: s.expected_cash_fils,
    countedFils: s.counted_cash_fils,
    differenceFils: s.counted_cash_fils - s.expected_cash_fils,
    note: s.note,
  }));
  for (const s of shiftRows) {
    const diff = s.counted_cash_fils - s.expected_cash_fils;
    if (Math.abs(diff) <= opts.toleranceFils || diff === 0) continue;
    flag(diff < 0 ? 'cash_short' : 'cash_over', s.id, s.closed_at, {
      userName: nameOf(s.closed_by),
      approverName: nameOf(s.approver_id),
      amountFils: diff,
      detail: { shift: s.id },
    });
  }

  // ---- sales: voids, discounts, price cuts, reprints
  const voids = db.all<{ id: number; receipt_no: number; voided_at: string; voided_by: number; void_approver_id: number | null; total_fils: number; print_count: number }>(
    `SELECT id, receipt_no, voided_at, voided_by, void_approver_id, total_fils, print_count FROM sales
      WHERE status = 'voided' AND voided_at >= ? AND voided_at < ?`,
    startIso,
    endIso,
  );
  for (const v of voids) {
    flag(v.print_count > 0 ? 'void_after_print' : 'void', v.id, v.voided_at, {
      userName: nameOf(v.voided_by),
      approverName: nameOf(v.void_approver_id),
      amountFils: v.total_fils,
      receiptNo: v.receipt_no,
    });
  }

  const sales = db.all<{
    id: number; receipt_no: number; created_at: string; cashier_id: number; approver_id: number | null; subtotal_fils: number;
    disc: number; total_fils: number; print_count: number; status: string;
  }>(
    `SELECT id, receipt_no, created_at, cashier_id, approver_id, subtotal_fils, line_discount_fils + cart_discount_fils AS disc,
            total_fils, print_count, status
       FROM sales WHERE created_at >= ? AND created_at < ?`,
    startIso,
    endIso,
  );
  // Over the discount limit, judged line by line exactly as the till does (discount, share of a cart
  // discount and any price typed lower, against the label price; rounding up to the nearest fils allowed).
  const lines = db.all<{ sale_id: number; list: number; total: number }>(
    `SELECT i.sale_id, i.list_price_fils * i.qty AS list, i.line_total_fils AS total
       FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ?`,
    startIso,
    endIso,
  );
  const worst = new Map<number, { pct: number; off: number }>();
  for (const l of lines) {
    const off = l.list - l.total;
    if (l.list <= 0 || off <= Math.ceil((l.list * opts.maxDiscountPct) / 100)) continue;
    const pct = (off * 100) / l.list;
    const w = worst.get(l.sale_id) ?? { pct: 0, off: 0 };
    worst.set(l.sale_id, { pct: Math.max(w.pct, pct), off: w.off + off });
  }
  for (const s of sales) {
    const w = worst.get(s.id);
    if (!w) continue;
    flag('discount_over_limit', s.id, s.created_at, {
      userName: nameOf(s.cashier_id),
      approverName: nameOf(s.approver_id),
      amountFils: -w.off,
      receiptNo: s.receipt_no,
      detail: { pct: Math.floor(w.pct * 10) / 10 },
    });
  }
  // Receipts printed again, at the time they were printed (each copy is logged).
  const reprints = db.all<{ id: number; at: string; user_id: number | null; approver_id: number | null; receipt_no: number; total_fils: number; created_at: string; after_json: string | null }>(
    `SELECT a.id, a.at, a.user_id, a.approver_id, s.receipt_no, s.total_fils, s.created_at, a.after_json
       FROM audit_log a JOIN sales s ON s.id = CAST(a.entity_id AS INTEGER)
      WHERE a.action_key = 'sale.reprint' AND a.at >= ? AND a.at < ?`,
    startIso,
    endIso,
  );
  for (const r of reprints) {
    const days = Math.floor((Date.parse(r.at) - Date.parse(r.created_at)) / DAY);
    flag('reprint', r.id, r.at, {
      userName: nameOf(r.user_id),
      approverName: nameOf(r.approver_id),
      amountFils: r.total_fils,
      receiptNo: r.receipt_no,
      detail: { days, ...(r.after_json?.includes('"pdf":true') ? { pdf: 1 } : {}) },
    });
  }

  // Items sold below their price on the label (price typed in by hand, not a discount).
  const cuts = db.all<{ sale_id: number; receipt_no: number; created_at: string; cashier_id: number; approver_id: number | null; cut: number; name_en: string; name_ar: string }>(
    `SELECT s.id AS sale_id, s.receipt_no, s.created_at, s.cashier_id, s.approver_id,
            SUM((i.list_price_fils - i.unit_price_fils) * i.qty) AS cut, MIN(i.name_en) AS name_en, MIN(i.name_ar) AS name_ar
       FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND i.unit_price_fils < i.list_price_fils AND s.created_at >= ? AND s.created_at < ?
      GROUP BY s.id`,
    startIso,
    endIso,
  );
  for (const c of cuts) {
    flag('price_cut', c.sale_id, c.created_at, {
      userName: nameOf(c.cashier_id),
      approverName: nameOf(c.approver_id),
      amountFils: -c.cut,
      receiptNo: c.receipt_no,
      detail: { itemEn: c.name_en, itemAr: c.name_ar },
    });
  }

  // ---- returns after the return period, and returns not put back on the shelf
  const refunds = db.all<{ id: number; refund_no: number; created_at: string; user_id: number; approver_id: number | null; total_fils: number; sale_at: string; receipt_no: number }>(
    `SELECT r.id, r.refund_no, r.created_at, r.user_id, r.approver_id, r.total_fils, s.created_at AS sale_at, s.receipt_no
       FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE r.created_at >= ? AND r.created_at < ?`,
    startIso,
    endIso,
  );
  for (const r of refunds) {
    const days = Math.floor((Date.parse(r.created_at) - Date.parse(r.sale_at)) / DAY);
    if (days > opts.returnDays) {
      flag('refund_late', r.id, r.created_at, {
        userName: nameOf(r.user_id),
        approverName: nameOf(r.approver_id),
        amountFils: -r.total_fils,
        receiptNo: r.receipt_no,
        detail: { days },
      });
    }
  }
  const kept = db.all<{ refund_id: number; created_at: string; user_id: number; receipt_no: number; units: number; value: number }>(
    `SELECT r.id AS refund_id, r.created_at, r.user_id, s.receipt_no, SUM(ri.qty) AS units, SUM(ri.qty * i.unit_cost_fils) AS value
       FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id JOIN sale_items i ON i.id = ri.sale_item_id JOIN sales s ON s.id = r.sale_id
      WHERE ri.restock = 0 AND i.variant_id IS NOT NULL AND r.created_at >= ? AND r.created_at < ?
      GROUP BY r.id`,
    startIso,
    endIso,
  );
  for (const k of kept) {
    flag('not_restocked', k.refund_id, k.created_at, { userName: nameOf(k.user_id), amountFils: -k.value, receiptNo: k.receipt_no, detail: { units: k.units } });
  }
  const notRestocked = { units: kept.reduce((a, k) => a + k.units, 0), valueFils: kept.reduce((a, k) => a + k.value, 0) };

  // ---- drawer opened without a sale
  const noSales = db.all<{ id: number; created_at: string; user_id: number; approver_id: number | null; reason: string }>(
    "SELECT id, created_at, user_id, approver_id, reason FROM cash_movements WHERE kind = 'no_sale' AND created_at >= ? AND created_at < ?",
    startIso,
    endIso,
  );
  for (const n of noSales) flag('no_sale', n.id, n.created_at, { userName: nameOf(n.user_id), approverName: nameOf(n.approver_id), detail: n.reason ? { reason: n.reason } : {} });

  // ---- stock: counts and write-offs
  const countRows = db.all<{ id: number; closed_at: string; scope: 'full' | 'category'; cat_en: string | null; cat_ar: string | null; closed_by: number; approver_id: number | null; uncounted_as_zero: number }>(
    `SELECT c.id, c.closed_at, c.scope, k.name_en AS cat_en, k.name_ar AS cat_ar, c.closed_by, c.approver_id, c.uncounted_as_zero
       FROM stock_counts c LEFT JOIN categories k ON k.id = c.category_id
      WHERE c.status = 'applied' AND c.closed_at >= ? AND c.closed_at < ? ORDER BY c.closed_at DESC`,
    startIso,
    endIso,
  );
  const counts: CountCheck[] = countRows.map((c) => {
    const lines = db.all<{ expected_qty: number; counted_qty: number | null; unit_cost_fils: number }>(
      'SELECT expected_qty, counted_qty, unit_cost_fils FROM stock_count_lines WHERE count_id = ?',
      c.id,
    );
    let counted = 0, missingUnits = 0, missingFils = 0, extraUnits = 0, extraFils = 0;
    for (const l of lines) {
      const qty = l.counted_qty ?? (c.uncounted_as_zero ? 0 : null);
      if (qty === null) continue;
      counted += 1;
      const d = qty - l.expected_qty;
      if (d < 0) {
        missingUnits -= d;
        missingFils -= d * l.unit_cost_fils;
      } else if (d > 0) {
        extraUnits += d;
        extraFils += d * l.unit_cost_fils;
      }
    }
    return { countId: c.id, closedAt: c.closed_at, scope: c.scope, categoryName: c.cat_en ?? '', linesCounted: counted, missingUnits, missingFils, extraUnits, extraFils };
  });
  for (const c of counts) {
    if (c.missingUnits > 0) {
      const row = countRows.find((r) => r.id === c.countId)!;
      flag('count_loss', c.countId, c.closedAt, {
        userName: nameOf(row.closed_by),
        approverName: nameOf(row.approver_id),
        amountFils: -c.missingFils,
        detail: { missing: c.missingUnits, extra: c.extraUnits },
      });
    }
  }
  const moves = db.all<{ id: number; at: string; reason: 'damaged' | 'lost' | 'adjust' | 'count'; qty_change: number; unit_cost_fils: number; user_id: number | null; approver_id: number | null; note: string; name_en: string; name_ar: string; size: string; color: string }>(
    `SELECT m.id, m.at, m.reason, m.qty_change, m.unit_cost_fils, m.user_id, m.approver_id, m.note, p.name_en, p.name_ar, v.size, v.color
       FROM stock_movements m JOIN product_variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id
      WHERE m.reason IN ('damaged','lost','adjust','count') AND m.at >= ? AND m.at < ?`,
    startIso,
    endIso,
  );
  const writeOffs = (['damaged', 'lost', 'adjust'] as const).map((reason) => {
    const ms = moves.filter((m) => m.reason === reason);
    return { reason, units: ms.reduce((a, m) => a + m.qty_change, 0), valueFils: ms.reduce((a, m) => a + m.qty_change * m.unit_cost_fils, 0) };
  });
  for (const m of moves) {
    if (m.reason === 'count' || m.qty_change >= 0) continue;
    flag('write_off', m.id, m.at, {
      userName: nameOf(m.user_id),
      approverName: nameOf(m.approver_id),
      amountFils: m.qty_change * m.unit_cost_fils,
      detail: { reason: m.reason, units: -m.qty_change, itemEn: m.name_en, itemAr: m.name_ar, size: m.size, color: m.color, ...(m.note ? { note: m.note } : {}) },
    });
  }
  // Everything that left the shelf without a sale, at cost: count differences, write-offs, returns kept back.
  // Gains found elsewhere don't hide losses: only what went missing is added up.
  const stockLossFils = -moves.reduce((a, m) => a + Math.min(0, m.qty_change * m.unit_cost_fils), 0) + notRestocked.valueFils;

  // ---- alarms (never shown inside a duress session)
  if (!opts.hideAlarms) {
    const alerts = db.all<{ id: number; at: string; kind: string; data_json: string }>(
      "SELECT id, at, kind, data_json FROM alerts WHERE kind IN ('failed_codes','duress') AND at >= ? AND at < ?",
      startIso,
      endIso,
    );
    for (const a of alerts) {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(a.data_json) as Record<string, unknown>;
      } catch {
        /* keep empty */
      }
      flag(a.kind as FlagKind, a.id, a.at, { detail: typeof data.attempts === 'number' ? { attempts: data.attempts } : {} });
    }
  }

  // ---- staff
  const staff = new Map<number, StaffCheck>();
  const person = (id: number) => {
    let s = staff.get(id);
    if (!s) staff.set(id, (s = { userId: id, name: nameOf(id) ?? '?', salesCount: 0, netFils: 0, voids: 0, refundsCount: 0, refundsFils: 0, discountFils: 0, noSales: 0, cashDifferenceFils: 0 }));
    return s;
  };
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const p = person(s.cashier_id);
    p.salesCount += 1;
    p.netFils += s.total_fils;
    p.discountFils += s.disc;
  }
  for (const v of voids) person(v.voided_by).voids += 1;
  for (const r of refunds) {
    const p = person(r.user_id);
    p.refundsCount += 1;
    p.refundsFils += r.total_fils;
    p.netFils -= r.total_fils;
  }
  for (const n of noSales) person(n.user_id).noSales += 1;
  for (const s of shiftRows) person(s.closed_by).cashDifferenceFils += s.counted_cash_fils - s.expected_cash_fils;

  const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
  flags.sort((a, b) => Number(a.review !== null) - Number(b.review !== null) || order[a.severity] - order[b.severity] || b.at.localeCompare(a.at));
  const open = flags.filter((f) => !f.review);
  return {
    range,
    toleranceFils: opts.toleranceFils,
    summary: {
      shiftsClosed: shifts.length,
      shiftsOff: shifts.filter((s) => Math.abs(s.differenceFils) > opts.toleranceFils).length,
      cashDifferenceFils: shifts.reduce((a, s) => a + s.differenceFils, 0),
      stockLossFils,
      toReview: open.length,
      high: open.filter((f) => f.severity === 'high').length,
    },
    flags,
    shifts,
    counts,
    writeOffs,
    notRestocked,
    staff: [...staff.values()].sort((a, b) => b.netFils - a.netFils),
  };
}

/** Reviews are stored per record: a cancelled sale stays reviewed even if its receipt is printed afterwards. */
function reviewKey(kind: FlagKind): string {
  return kind === 'void_after_print' ? 'void' : kind;
}

/**
 * Marks a flagged item as looked at, with what was found. Only an item flagged, and not yet checked, in the
 * report the person is looking at can be marked, so nothing can be marked before it happens.
 */
export function reviewFlag(db: Db, actor: Actor, report: ChecksReport, kind: string, refId: number, note: string): void {
  if (!(FLAG_KINDS as string[]).includes(kind)) throw invalid('Unknown check.');
  const f = report.flags.find((x) => x.kind === kind && x.refId === refId);
  if (!f) throw new AppError('not_found', 'That item isn’t flagged in this period.');
  if (f.review) throw new AppError('conflict', 'This was already checked.');
  const clean = String(note ?? '').trim().slice(0, 300);
  db.tx(() => {
    db.run('INSERT INTO check_reviews (kind, ref_id, user_id, note) VALUES (?, ?, ?, ?)', reviewKey(f.kind), refId, actor.userId, clean);
    audit(db, actor, { action: 'checks.review', entity: kind, entityId: refId, after: { note: clean } });
  });
}
