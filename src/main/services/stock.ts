import type { Db } from '../db/db.ts';
import type { AdjustReason, Movement, MovementReason, ReceiveLine, StorageLine } from '../../shared/inventory.ts';
import { ADJUST_REASONS } from '../../shared/inventory.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';

export interface MovementInput {
  variantId: number;
  qtyChange: number;
  reason: MovementReason;
  refType?: string | null;
  refId?: number | null;
  unitCostFils?: number;
  note?: string;
}

/** The only way a stock quantity changes. Writes the movement and updates the cached quantity. */
export function applyMovement(db: Db, actor: Actor, m: MovementInput): number {
  if (!Number.isSafeInteger(m.qtyChange) || m.qtyChange === 0) throw invalid('Quantity change must be a whole number other than 0.');
  const v = db.get<{ qty_on_hand: number; cost_fils: number }>('SELECT qty_on_hand, cost_fils FROM product_variants WHERE id = ?', m.variantId);
  if (!v) throw new AppError('not_found', 'Item not found.');
  const after = v.qty_on_hand + m.qtyChange;
  db.run('UPDATE product_variants SET qty_on_hand = ? WHERE id = ?', after, m.variantId);
  db.run(
    `INSERT INTO stock_movements (variant_id, qty_change, reason, ref_type, ref_id, unit_cost_fils, qty_after, note, user_id, approver_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.variantId,
    m.qtyChange,
    m.reason,
    m.refType ?? null,
    m.refId ?? null,
    m.unitCostFils ?? v.cost_fils,
    after,
    String(m.note ?? '').slice(0, 300),
    actor.userId,
    actor.approverId ?? null,
  );
  return after;
}

/** Weighted-average cost after receiving qty at unitCost. Stock below zero counts as zero. */
export function weightedCost(oldQty: number, oldCost: number, qty: number, unitCost: number): number {
  const base = Math.max(oldQty, 0);
  if (base + qty <= 0) return unitCost;
  return Math.round((base * oldCost + qty * unitCost) / (base + qty));
}

export function receiveStock(
  db: Db,
  actor: Actor,
  input: { supplierId: number | null; reference: string; notes: string; lines: ReceiveLine[] },
  opts: { useCurrentCost?: boolean } = {},
): number {
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (lines.length === 0) throw invalid('Add at least one item.');
  for (const l of lines) {
    if (!Number.isSafeInteger(l.qty) || l.qty <= 0) throw invalid('Each quantity must be a whole number above 0.');
    if (!Number.isSafeInteger(l.unitCostFils) || l.unitCostFils < 0) throw invalid('Each cost must be 0 or more.');
  }
  return db.tx(() => {
    if (input.supplierId && !db.get('SELECT 1 FROM suppliers WHERE id = ?', input.supplierId)) throw invalid('Supplier not found.');
    const costOf = (l: ReceiveLine) =>
      opts.useCurrentCost ? (db.get<{ cost_fils: number }>('SELECT cost_fils FROM product_variants WHERE id = ?', l.variantId)?.cost_fils ?? 0) : l.unitCostFils;
    const total = lines.reduce((s, l) => s + l.qty * costOf(l), 0);
    const { lastInsertRowid: purchaseId } = db.run(
      'INSERT INTO purchases (supplier_id, reference, notes, user_id, approver_id, total_cost_fils) VALUES (?, ?, ?, ?, ?, ?)',
      input.supplierId || null,
      String(input.reference ?? '').trim().slice(0, 80),
      String(input.notes ?? '').trim().slice(0, 500),
      actor.userId,
      actor.approverId ?? null,
      total,
    );
    for (const l of lines) {
      const v = db.get<{ qty_on_hand: number; cost_fils: number }>('SELECT qty_on_hand, cost_fils FROM product_variants WHERE id = ?', l.variantId);
      if (!v) throw new AppError('not_found', 'Item not found.');
      // Someone who cannot see costs records the delivery at the current cost, leaving the average unchanged.
      const unitCost = opts.useCurrentCost ? v.cost_fils : l.unitCostFils;
      db.run('INSERT INTO purchase_lines (purchase_id, variant_id, qty, unit_cost_fils) VALUES (?, ?, ?, ?)', purchaseId, l.variantId, l.qty, unitCost);
      db.run('UPDATE product_variants SET cost_fils = ? WHERE id = ?', weightedCost(v.qty_on_hand, v.cost_fils, l.qty, unitCost), l.variantId);
      applyMovement(db, actor, { variantId: l.variantId, qtyChange: l.qty, reason: 'receive', refType: 'purchase', refId: purchaseId, unitCostFils: unitCost });
    }
    audit(db, actor, { action: 'stock.receive', entity: 'purchase', entityId: purchaseId, after: { lines: lines.length, units: lines.reduce((s, l) => s + l.qty, 0), totalCostFils: total } });
    return purchaseId;
  });
}

/** Sets a size/color's stock to a counted number, or removes damaged/lost units. */
export function adjustStock(
  db: Db,
  actor: Actor,
  input: { variantId: number; reason: AdjustReason; newQty?: number; qty?: number; note: string },
): number {
  if (!ADJUST_REASONS.includes(input.reason)) throw invalid('Choose a reason.');
  return db.tx(() => {
    const v = db.get<{ qty_on_hand: number }>('SELECT qty_on_hand FROM product_variants WHERE id = ?', input.variantId);
    if (!v) throw new AppError('not_found', 'Item not found.');
    let change: number;
    if (input.reason === 'adjust') {
      if (!Number.isSafeInteger(input.newQty) || (input.newQty as number) < 0) throw invalid('Enter the correct quantity (0 or more).');
      change = (input.newQty as number) - v.qty_on_hand;
    } else {
      if (!Number.isSafeInteger(input.qty) || (input.qty as number) <= 0) throw invalid('Enter how many pieces (1 or more).');
      change = -(input.qty as number);
    }
    if (change === 0) return v.qty_on_hand;
    const after = applyMovement(db, actor, { variantId: input.variantId, qtyChange: change, reason: input.reason, note: input.note });
    audit(db, actor, { action: 'stock.adjust', entity: 'variant', entityId: input.variantId, before: { qty: v.qty_on_hand }, after: { qty: after, reason: input.reason, note: input.note } });
    return after;
  });
}

/** Adds units to the outside storage (not in the shop, not for sale). */
export function addToStorage(db: Db, actor: Actor, lines: StorageLine[], opts: { useCurrentCost: boolean; note?: string }): void {
  checkLines(lines);
  db.tx(() => {
    for (const l of lines) {
      const v = db.get<{ qty_on_hand: number; qty_outside: number; cost_fils: number }>('SELECT qty_on_hand, qty_outside, cost_fils FROM product_variants WHERE id = ?', l.variantId);
      if (!v) throw new AppError('not_found', 'Item not found.');
      const unitCost = opts.useCurrentCost || !Number.isSafeInteger(l.unitCostFils) || (l.unitCostFils as number) < 0 ? v.cost_fils : (l.unitCostFils as number);
      // One average cost for the item, across the shop and the storage.
      const cost = weightedCost(Math.max(v.qty_on_hand, 0) + v.qty_outside, v.cost_fils, l.qty, unitCost);
      db.run('UPDATE product_variants SET qty_outside = qty_outside + ?, cost_fils = ? WHERE id = ?', l.qty, cost, l.variantId);
      storageMove(db, actor, l.variantId, l.qty, 'add', v.qty_outside + l.qty, unitCost, opts.note);
    }
    audit(db, actor, { action: 'storage.add', after: { lines: lines.length, units: lines.reduce((s, l) => s + l.qty, 0) } });
  });
}

/** Moves units from the outside storage into the shop, where they can be sold. */
export function bringIntoStore(db: Db, actor: Actor, lines: StorageLine[], note?: string): void {
  checkLines(lines);
  db.tx(() => {
    for (const l of lines) {
      const v = db.get<{ qty_outside: number; cost_fils: number }>('SELECT qty_outside, cost_fils FROM product_variants WHERE id = ?', l.variantId);
      if (!v) throw new AppError('not_found', 'Item not found.');
      if (l.qty > v.qty_outside) throw invalid(`Only ${v.qty_outside} of an item are in the outside storage.`);
      db.run('UPDATE product_variants SET qty_outside = qty_outside - ? WHERE id = ?', l.qty, l.variantId);
      storageMove(db, actor, l.variantId, -l.qty, 'bring_in', v.qty_outside - l.qty, v.cost_fils, note);
      applyMovement(db, actor, { variantId: l.variantId, qtyChange: l.qty, reason: 'receive', refType: 'outside_storage', unitCostFils: v.cost_fils, note: note ?? '' });
    }
    audit(db, actor, { action: 'storage.bring_in', after: { lines: lines.length, units: lines.reduce((s, l) => s + l.qty, 0) } });
  });
}

/** Corrects the number kept in the outside storage after counting it. */
export function setStorageQty(db: Db, actor: Actor, variantId: number, qty: number, note: string): number {
  if (!Number.isSafeInteger(qty) || qty < 0) throw invalid('Enter a whole number, 0 or more.');
  return db.tx(() => {
    const v = db.get<{ qty_outside: number; cost_fils: number }>('SELECT qty_outside, cost_fils FROM product_variants WHERE id = ?', variantId);
    if (!v) throw new AppError('not_found', 'Item not found.');
    if (qty === v.qty_outside) return qty;
    db.run('UPDATE product_variants SET qty_outside = ? WHERE id = ?', qty, variantId);
    storageMove(db, actor, variantId, qty - v.qty_outside, 'adjust', qty, v.cost_fils, note);
    audit(db, actor, { action: 'storage.adjust', entity: 'variant', entityId: variantId, before: { qty: v.qty_outside }, after: { qty } });
    return qty;
  });
}

function checkLines(lines: StorageLine[]): void {
  if (!Array.isArray(lines) || lines.length === 0) throw invalid('Add at least one item.');
  if (lines.length > 500) throw invalid('Up to 500 lines at a time.');
  for (const l of lines) {
    if (!Number.isSafeInteger(l.qty) || l.qty <= 0) throw invalid('Each quantity must be a whole number above 0.');
  }
}

function storageMove(db: Db, actor: Actor, variantId: number, change: number, reason: 'add' | 'bring_in' | 'adjust', after: number, unitCost: number, note?: string): void {
  db.run(
    'INSERT INTO storage_movements (variant_id, qty_change, reason, qty_after, unit_cost_fils, note, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    variantId,
    change,
    reason,
    after,
    unitCost,
    String(note ?? '').trim().slice(0, 300),
    actor.userId,
  );
}

export function listMovements(db: Db, variantId: number, limit = 200): Movement[] {
  return db
    .all<{
      id: number; at: string; variant_id: number; qty_change: number; qty_after: number; reason: MovementReason;
      ref_type: string | null; ref_id: number | null; note: string; user_name: string | null; approver_name: string | null; location: 'store' | 'outside';
    }>(
      `SELECT * FROM (
         SELECT m.id, m.at, m.variant_id, m.qty_change, m.qty_after, m.reason, m.ref_type, m.ref_id, m.note,
                u.name AS user_name, a.name AS approver_name, 'store' AS location
           FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id LEFT JOIN users a ON a.id = m.approver_id
          WHERE m.variant_id = ?
         UNION ALL
         SELECT -m.id, m.at, m.variant_id, m.qty_change, m.qty_after, 'storage_' || m.reason, NULL, NULL, m.note,
                u.name, NULL, 'outside'
           FROM storage_movements m LEFT JOIN users u ON u.id = m.user_id
          WHERE m.variant_id = ?
       ) ORDER BY at DESC, location DESC, abs(id) DESC LIMIT ?`,
      variantId,
      variantId,
      Math.min(Math.max(limit, 1), 1000),
    )
    .map((r) => ({
      id: r.id, at: r.at, variantId: r.variant_id, qtyChange: r.qty_change, qtyAfter: r.qty_after, reason: r.reason,
      refType: r.ref_type, refId: r.ref_id, note: r.note, userName: r.user_name, approverName: r.approver_name, location: r.location,
    }));
}
