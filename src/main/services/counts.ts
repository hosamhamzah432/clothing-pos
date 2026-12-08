import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { cleanBarcode } from './barcodes.ts';
import { applyMovement } from './stock.ts';
import type { CountLine, CountSummary } from '../../shared/counts.ts';

export type { CountLine, CountSummary };

// A stock count lists every size/color in scope. The expected quantity of each one is taken
// again the moment it is first counted, so sales or deliveries before that moment are already
// in it, and those after it are kept on top. Applying corrects stock by (counted − expected).

function openCount(db: Db, id: number): void {
  const c = db.get<{ status: string }>('SELECT status FROM stock_counts WHERE id = ?', id);
  if (!c) throw new AppError('not_found', 'Stock count not found.');
  if (c.status !== 'open') throw new AppError('conflict', 'This stock count is already closed.');
}

/** The first time a line is counted, its expected quantity becomes the stock at that moment. */
function snapshotOnFirstCount(db: Db, countId: number, variantId: number): void {
  db.run(
    `UPDATE stock_count_lines SET expected_qty = (SELECT qty_on_hand FROM product_variants WHERE id = ?)
      WHERE count_id = ? AND variant_id = ? AND counted_qty IS NULL`,
    variantId,
    countId,
    variantId,
  );
}

export function startCount(db: Db, actor: Actor, input: { scope: 'full' | 'category'; categoryId: number | null; note: string }): number {
  if (input.scope !== 'full' && input.scope !== 'category') throw invalid('Choose what to count.');
  if (input.scope === 'category' && !input.categoryId) throw invalid('Choose a category.');
  return db.tx(() => {
    if (db.get("SELECT 1 FROM stock_counts WHERE status = 'open'")) throw new AppError('conflict', 'A stock count is already in progress. Finish or cancel it first.');
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO stock_counts (scope, category_id, note, started_by) VALUES (?, ?, ?, ?)',
      input.scope,
      input.scope === 'category' ? input.categoryId : null,
      String(input.note ?? '').trim().slice(0, 200),
      actor.userId,
    );
    const scopeSql =
      input.scope === 'category' ? 'AND (p.category_id = ? OR p.category_id IN (SELECT id FROM categories WHERE parent_id = ?))' : '';
    const params = input.scope === 'category' ? [input.categoryId!, input.categoryId!] : [];
    const r = db.run(
      `INSERT INTO stock_count_lines (count_id, variant_id, expected_qty, unit_cost_fils)
       SELECT ?, v.id, v.qty_on_hand, v.cost_fils
         FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE v.is_active = 1 AND p.is_active = 1 ${scopeSql}`,
      id,
      ...params,
    );
    if (r.changes === 0) throw invalid('There are no items to count here.');
    audit(db, actor, { action: 'stock.count_start', entity: 'stock_count', entityId: id, after: { scope: input.scope, categoryId: input.categoryId, lines: r.changes } });
    return id;
  });
}

/** Adds one piece by barcode (a scan). Returns the line, or throws if the barcode is not in this count. */
export function scanCount(db: Db, actor: Actor, countId: number, barcode: string): number {
  const code = cleanBarcode(barcode);
  if (!code) throw invalid('That is not a barcode.');
  return db.tx(() => {
    openCount(db, countId);
    const line = db.get<{ variant_id: number; counted_qty: number | null }>(
      `SELECT l.variant_id, l.counted_qty FROM stock_count_lines l JOIN product_variants v ON v.id = l.variant_id
        WHERE l.count_id = ? AND v.barcode = ?`,
      countId,
      code,
    );
    if (!line) throw new AppError('not_found', `Barcode ${code} is not part of this count.`);
    snapshotOnFirstCount(db, countId, line.variant_id);
    db.run(
      `UPDATE stock_count_lines SET counted_qty = COALESCE(counted_qty, 0) + 1, counted_at = ${NOW_SQL}, counted_by = ? WHERE count_id = ? AND variant_id = ?`,
      actor.userId,
      countId,
      line.variant_id,
    );
    return line.variant_id;
  });
}

/** Sets a counted quantity directly; null clears it back to "not counted". */
export function setCounted(db: Db, actor: Actor, countId: number, variantId: number, qty: number | null): void {
  if (qty !== null && (!Number.isSafeInteger(qty) || qty < 0 || qty > 1_000_000)) throw invalid('Counted quantity must be a whole number, 0 or more.');
  db.tx(() => {
    openCount(db, countId);
    if (qty !== null) snapshotOnFirstCount(db, countId, variantId);
    const r = db.run(
      `UPDATE stock_count_lines SET counted_qty = ?, counted_at = ${NOW_SQL}, counted_by = ? WHERE count_id = ? AND variant_id = ?`,
      qty,
      actor.userId,
      countId,
      variantId,
    );
    if (r.changes === 0) throw new AppError('not_found', 'That item is not part of this count.');
  });
}

export function applyCount(db: Db, actor: Actor, countId: number, opts: { uncountedAsZero: boolean }): void {
  db.tx(() => {
    openCount(db, countId);
    const lines = db.all<{ variant_id: number; expected_qty: number; counted_qty: number | null; unit_cost_fils: number }>(
      'SELECT variant_id, expected_qty, counted_qty, unit_cost_fils FROM stock_count_lines WHERE count_id = ?',
      countId,
    );
    let changed = 0;
    for (const l of lines) {
      let expected = l.expected_qty;
      if (l.counted_qty === null) {
        if (!opts.uncountedAsZero) continue;
        // Not found on the shelves: whatever the system holds now goes to zero.
        snapshotOnFirstCount(db, countId, l.variant_id);
        db.run('UPDATE stock_count_lines SET counted_qty = 0 WHERE count_id = ? AND variant_id = ?', countId, l.variant_id);
        expected = db.get<{ e: number }>('SELECT expected_qty AS e FROM stock_count_lines WHERE count_id = ? AND variant_id = ?', countId, l.variant_id)!.e;
      }
      const counted = l.counted_qty ?? 0;
      const delta = counted - expected;
      if (delta === 0) continue;
      applyMovement(db, actor, { variantId: l.variant_id, qtyChange: delta, reason: 'count', refType: 'stock_count', refId: countId, unitCostFils: l.unit_cost_fils });
      changed++;
    }
    db.run(
      `UPDATE stock_counts SET status = 'applied', closed_by = ?, approver_id = ?, closed_at = ${NOW_SQL}, uncounted_as_zero = ? WHERE id = ?`,
      actor.userId,
      actor.approverId ?? null,
      opts.uncountedAsZero ? 1 : 0,
      countId,
    );
    audit(db, actor, { action: 'stock.count_apply', entity: 'stock_count', entityId: countId, after: { corrected: changed, uncountedAsZero: opts.uncountedAsZero } });
  });
}

export function cancelCount(db: Db, actor: Actor, countId: number): void {
  db.tx(() => {
    openCount(db, countId);
    db.run(`UPDATE stock_counts SET status = 'cancelled', closed_by = ?, closed_at = ${NOW_SQL} WHERE id = ?`, actor.userId, countId);
    audit(db, actor, { action: 'stock.count_cancel', entity: 'stock_count', entityId: countId });
  });
}

const SUMMARY_SQL = `
  SELECT c.*, su.name AS started_name, cu.name AS closed_name, au.name AS approver_name,
         COUNT(l.id) AS lines,
         SUM(l.counted_qty IS NOT NULL) AS counted,
         SUM(l.counted_qty IS NOT NULL AND l.counted_qty <> l.expected_qty) AS differences,
         SUM(CASE WHEN l.counted_qty < l.expected_qty THEN l.expected_qty - l.counted_qty ELSE 0 END) AS missing_units,
         SUM(CASE WHEN l.counted_qty > l.expected_qty THEN l.counted_qty - l.expected_qty ELSE 0 END) AS extra_units,
         SUM(CASE WHEN l.counted_qty IS NOT NULL THEN (l.counted_qty - l.expected_qty) * l.unit_cost_fils ELSE 0 END) AS variance_cost
    FROM stock_counts c
    JOIN users su ON su.id = c.started_by
    LEFT JOIN users cu ON cu.id = c.closed_by
    LEFT JOIN users au ON au.id = c.approver_id
    LEFT JOIN stock_count_lines l ON l.count_id = c.id`;

interface SummaryRow {
  id: number; scope: 'full' | 'category'; category_id: number | null; status: CountSummary['status']; note: string;
  started_at: string; started_name: string; closed_at: string | null; closed_name: string | null; approver_name: string | null;
  lines: number; counted: number | null; differences: number | null; missing_units: number | null; extra_units: number | null; variance_cost: number | null;
}

function toSummary(r: SummaryRow, showCost: boolean): CountSummary {
  return {
    id: r.id, scope: r.scope, categoryId: r.category_id, status: r.status, note: r.note,
    startedAt: r.started_at, startedBy: r.started_name, closedAt: r.closed_at, closedBy: r.closed_name, approvedBy: r.approver_name,
    lines: r.lines, counted: r.counted ?? 0, differences: r.differences ?? 0,
    missingUnits: r.missing_units ?? 0, extraUnits: r.extra_units ?? 0,
    varianceCostFils: showCost ? r.variance_cost ?? 0 : null,
  };
}

export function listCounts(db: Db, showCost: boolean, showOpenVariance: boolean): CountSummary[] {
  return db.all<SummaryRow>(`${SUMMARY_SQL} GROUP BY c.id ORDER BY c.id DESC LIMIT 100`).map((r) => {
    const s = toSummary(r, showCost);
    // A blind counter must not see differences of the count in progress.
    if (s.status === 'open' && !showOpenVariance) hideVariance(s);
    return s;
  });
}

function hideVariance(s: CountSummary): void {
  s.differences = 0;
  s.missingUnits = 0;
  s.extraUnits = 0;
  s.varianceCostFils = null;
}

export function getCount(
  db: Db,
  countId: number,
  opts: { showCost: boolean; showExpected: boolean; filter: 'all' | 'uncounted' | 'differences' },
): { summary: CountSummary; lines: CountLine[] } {
  const s = db.get<SummaryRow>(`${SUMMARY_SQL} WHERE c.id = ? GROUP BY c.id`, countId);
  if (!s) throw new AppError('not_found', 'Stock count not found.');
  const filterSql =
    opts.filter === 'uncounted' ? 'AND l.counted_qty IS NULL' : opts.filter === 'differences' ? 'AND l.counted_qty IS NOT NULL AND l.counted_qty <> l.expected_qty' : '';
  const rows = db.all<{
    variant_id: number; product_id: number; name_en: string; name_ar: string; size: string; color: string; barcode: string;
    expected_qty: number; counted_qty: number | null; unit_cost_fils: number;
  }>(
    `SELECT l.variant_id, p.id AS product_id, p.name_en, p.name_ar, v.size, v.color, v.barcode, l.expected_qty, l.counted_qty, l.unit_cost_fils
       FROM stock_count_lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
      WHERE l.count_id = ? ${filterSql}
      ORDER BY p.name_en, p.id, v.id`,
    countId,
  );
  // Expected quantities are hidden while counting for people who cannot apply the count (blind count).
  const reveal = opts.showExpected || s.status !== 'open';
  const summary = toSummary(s, opts.showCost);
  if (!reveal) hideVariance(summary);
  return {
    summary,
    lines: rows.map((r) => {
      const variance = r.counted_qty === null ? null : r.counted_qty - r.expected_qty;
      return {
        variantId: r.variant_id, productId: r.product_id, nameEn: r.name_en, nameAr: r.name_ar, size: r.size, color: r.color, barcode: r.barcode,
        expectedQty: reveal ? r.expected_qty : null,
        countedQty: r.counted_qty,
        varianceQty: reveal ? variance : null,
        varianceCostFils: reveal && opts.showCost && variance !== null ? variance * r.unit_cost_fils : null,
      };
    }),
  };
}
