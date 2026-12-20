import { randomInt } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { ActionKey } from '../../shared/permissions.ts';
import type {
  CartLineInput,
  Discount,
  HeldSale,
  PaymentMethod,
  QuickButton,
  Receipt,
  RefundMethod,
  RefundResult,
  SaleInput,
  SalesSettings,
} from '../../shared/sales.ts';
import { PAYMENT_METHODS, linesOverLimit, priceCart, refundShare, scopeKey } from '../../shared/sales.ts';
import type { RefundReceipt } from '../../shared/receipt.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { applyMovement } from './stock.ts';
import { requireOpenShift, shiftReport } from './shifts.ts';
import { getInternal, setInternal } from './settings.ts';

const MAX_LINES = 200;

interface ResolvedLine {
  input: CartLineInput;
  variantId: number | null;
  quickButtonId: number | null;
  categoryId: number | null;
  nameEn: string;
  nameAr: string;
  size: string;
  color: string;
  barcode: string;
  listPriceFils: number;
  unitCostFils: number;
  stock: number | null;
}

function cleanDiscount(d: Discount | null | undefined): Discount | null {
  if (!d) return null;
  if (d.kind !== 'pct' && d.kind !== 'amount') throw invalid('Unknown discount.');
  if (!Number.isSafeInteger(d.value) || d.value < 0) throw invalid('Discounts must be 0 or more.');
  if (d.kind === 'pct' && d.value > 10000) throw invalid('A discount cannot be more than 100%.');
  return d.value === 0 ? null : d;
}

/** Checks a cart, prices it from the stored prices, and lists the permissions it needs. */
export function analyseSale(db: Db, input: SaleInput, settings: SalesSettings) {
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (lines.length === 0) throw invalid('The sale is empty.');
  if (lines.length > MAX_LINES) throw invalid(`A sale can have up to ${MAX_LINES} lines.`);
  const needs = new Set<ActionKey>(['sale.create']);

  const resolved: ResolvedLine[] = lines.map((l) => {
    if (!Number.isSafeInteger(l.qty) || l.qty < 1 || l.qty > 9999) throw invalid('Quantities must be whole numbers from 1 to 9,999.');
    if (!Number.isSafeInteger(l.unitPriceFils) || l.unitPriceFils < 0) throw invalid('Prices must be 0 or more.');
    if (l.variantId) {
      const v = db.get<{
        id: number; category_id: number; name_en: string; name_ar: string; size: string; color: string; barcode: string;
        price_fils: number; cost_fils: number; qty_on_hand: number; v_active: number; p_active: number;
      }>(
        `SELECT v.id, p.category_id, p.name_en, p.name_ar, v.size, v.color, v.barcode, v.price_fils, v.cost_fils, v.qty_on_hand,
                v.is_active AS v_active, p.is_active AS p_active
           FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`,
        l.variantId,
      );
      if (!v || !v.v_active || !v.p_active) throw new AppError('not_found', 'An item in the sale is no longer for sale.');
      return {
        input: l, variantId: v.id, quickButtonId: null, categoryId: v.category_id, nameEn: v.name_en, nameAr: v.name_ar,
        size: v.size, color: v.color, barcode: v.barcode, listPriceFils: v.price_fils, unitCostFils: v.cost_fils, stock: v.qty_on_hand,
      };
    }
    if (l.quickButtonId) {
      const q = db.get<{ id: number; label_en: string; label_ar: string; amount_fils: number; category_id: number | null }>(
        'SELECT * FROM quick_buttons WHERE id = ? AND is_active = 1',
        l.quickButtonId,
      );
      if (!q) throw new AppError('not_found', 'That quick sale button no longer exists.');
      needs.add('sale.quick_button');
      return {
        input: l, variantId: null, quickButtonId: q.id, categoryId: q.category_id, nameEn: `Quick sale ${q.label_en}`, nameAr: `بيع سريع ${q.label_ar}`,
        size: '', color: '', barcode: '', listPriceFils: q.amount_fils, unitCostFils: 0, stock: null,
      };
    }
    throw invalid('Each line needs an item or a quick sale button.');
  });

  // What needs permission, and for which part of the sale. A "scope" says exactly what an approval
  // must have been given for (see ApprovalScope): the same line with the same price and discount,
  // or the same whole-sale discount.
  const cartDiscount = cleanDiscount(input.cartDiscount);
  const priced = priceCart(
    resolved.map((r) => ({ unitPriceFils: r.input.unitPriceFils, qty: r.input.qty, discount: cleanDiscount(r.input.discount), listPriceFils: r.listPriceFils })),
    cartDiscount,
    settings.taxRateBp,
  );
  const lineScope = (r: ResolvedLine) =>
    scopeKey({ kind: 'line', variantId: r.variantId, quickButtonId: r.quickButtonId, qty: r.input.qty, unitPriceFils: r.input.unitPriceFils, discount: cleanDiscount(r.input.discount) });
  const cartScope = scopeKey({ kind: 'cart', discount: cartDiscount });
  const scoped: { action: ActionKey; scope: string }[] = [];

  resolved.forEach((r) => {
    // A typed price for an item saved without one is not a price change.
    if (r.input.unitPriceFils !== r.listPriceFils && r.listPriceFils > 0) scoped.push({ action: 'sale.price_override', scope: lineScope(r) });
    if (cleanDiscount(r.input.discount)) scoped.push({ action: 'sale.discount_line', scope: lineScope(r) });
  });
  if (cartDiscount) scoped.push({ action: 'sale.discount_cart', scope: cartScope });
  // Over the limit: all discounts and price cuts on a piece together. Blamed on the whole-sale
  // discount when there is one (it was added last), otherwise on the line itself.
  for (const i of linesOverLimit(priced, settings.maxDiscountPct)) {
    scoped.push({ action: 'sale.discount_over_limit', scope: cartDiscount ? cartScope : lineScope(resolved[i]) });
  }
  for (const x of scoped) needs.add(x.action);
  if (String(input.customerName ?? '').trim() || String(input.customerPhone ?? '').trim()) needs.add('sale.attach_customer');

  if (!settings.allowNegativeStock) {
    const want = new Map<number, number>();
    for (const r of resolved) if (r.variantId) want.set(r.variantId, (want.get(r.variantId) ?? 0) + r.input.qty);
    for (const r of resolved) {
      if (r.variantId && r.stock !== null && (want.get(r.variantId) ?? 0) > r.stock) {
        throw new AppError('conflict', `Not enough stock of ${r.nameEn} ${[r.size, r.color].filter(Boolean).join(' ')}.`);
      }
    }
  }
  return { resolved, priced, cartDiscount, needs, scoped };
}

function nextNumber(db: Db, key: string): number {
  const n = (getInternal<number>(db, key) ?? 0) + 1;
  setInternal(db, key, n);
  return n;
}

function newCreditCode(db: Db): string {
  for (;;) {
    const code = String(randomInt(10_000_000, 99_999_999));
    if (!db.get('SELECT 1 FROM credit_notes WHERE code = ?', code)) return code;
  }
}

export function checkCredit(db: Db, code: string): { code: string; balanceFils: number } | null {
  const c = db.get<{ code: string; balance_fils: number }>('SELECT code, balance_fils FROM credit_notes WHERE code = ?', String(code ?? '').trim());
  return c ? { code: c.code, balanceFils: c.balance_fils } : null;
}

/** Saves a sale. Permissions must already be checked by the caller (see analyseSale().needs). */
export function completeSale(db: Db, actor: Actor, input: SaleInput, settings: SalesSettings): number {
  return db.tx(() => {
    const shift = requireOpenShift(db);
    const { resolved, priced } = analyseSale(db, input, settings);

    let repId = actor.userId!;
    if (input.repId && input.repId !== actor.userId) {
      if (!db.get('SELECT 1 FROM users WHERE id = ? AND is_active = 1', input.repId)) throw invalid('That sales rep is not active.');
      repId = input.repId;
    }

    // Payments must cover the total exactly; cash may be handed over in excess and change given.
    const payments = Array.isArray(input.payments) ? input.payments : [];
    let paid = 0;
    for (const p of payments) {
      if (!PAYMENT_METHODS.includes(p.method) || !settings.enabledMethods.includes(p.method)) throw invalid('That payment method is turned off.');
      if (!Number.isSafeInteger(p.amountFils) || p.amountFils <= 0) throw invalid('Each payment must be more than 0.');
      if (p.method === 'cash' && p.tenderedFils !== undefined && (!Number.isSafeInteger(p.tenderedFils) || p.tenderedFils < p.amountFils)) {
        throw invalid('Cash received must be at least the cash amount.');
      }
      paid += p.amountFils;
    }
    if (paid !== priced.total) throw invalid('The payments do not add up to the total.');

    const receiptNo = nextNumber(db, 'receipt_seq');
    const costTotal = resolved.reduce((s, r) => s + r.unitCostFils * r.input.qty, 0);
    const { lastInsertRowid: saleId } = db.run(
      `INSERT INTO sales (receipt_no, shift_id, cashier_id, rep_id, approver_id, customer_name, customer_phone, items_count,
                          subtotal_fils, line_discount_fils, cart_discount_fils, total_fils, tax_fils, cost_total_fils, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      receiptNo, shift.id, actor.userId, repId, actor.approverId ?? null,
      String(input.customerName ?? '').trim().slice(0, 80), String(input.customerPhone ?? '').trim().slice(0, 30),
      resolved.reduce((s, r) => s + r.input.qty, 0),
      priced.subtotal, priced.lineDiscount, priced.cartDiscount, priced.total, priced.tax, costTotal,
      String(input.note ?? '').trim().slice(0, 300),
    );

    resolved.forEach((r, i) => {
      const p = priced.lines[i];
      db.run(
        `INSERT INTO sale_items (sale_id, variant_id, quick_button_id, category_id, name_en, name_ar, size, color, barcode, qty,
                                 list_price_fils, unit_price_fils, line_discount_fils, cart_discount_fils, line_total_fils, unit_cost_fils)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        saleId, r.variantId, r.quickButtonId, r.categoryId, r.nameEn, r.nameAr, r.size, r.color, r.barcode, r.input.qty,
        r.listPriceFils, r.input.unitPriceFils, p.lineDiscount, p.cartDiscount, p.total, r.unitCostFils,
      );
      if (r.variantId) {
        applyMovement(db, actor, { variantId: r.variantId, qtyChange: -r.input.qty, reason: 'sale', refType: 'sale', refId: saleId, unitCostFils: r.unitCostFils });
      }
    });

    for (const p of payments) {
      let creditId: number | null = null;
      if (p.method === 'credit') {
        const c = db.get<{ id: number; balance_fils: number }>('SELECT id, balance_fils FROM credit_notes WHERE code = ?', String(p.creditCode ?? '').trim());
        if (!c) throw new AppError('not_found', 'That store credit code was not found.');
        if (c.balance_fils < p.amountFils) throw new AppError('conflict', 'Not enough store credit left on that code.');
        db.run('UPDATE credit_notes SET balance_fils = balance_fils - ? WHERE id = ?', p.amountFils, c.id);
        creditId = c.id;
      }
      const tendered = p.method === 'cash' ? p.tenderedFils ?? p.amountFils : 0;
      db.run(
        'INSERT INTO payments (sale_id, shift_id, method, amount_fils, tendered_fils, change_fils, credit_note_id, reference) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        saleId, shift.id, p.method, p.amountFils, tendered, p.method === 'cash' ? tendered - p.amountFils : 0, creditId,
        String(p.reference ?? '').trim().slice(0, 60),
      );
    }

    audit(db, actor, {
      action: 'sale.create',
      entity: 'sale',
      entityId: saleId,
      after: { receiptNo, totalFils: priced.total, items: resolved.length, discountFils: priced.lineDiscount + priced.cartDiscount, repId },
    });
    return saleId;
  });
}

export function daysSince(iso: string, now: number): number {
  return Math.floor((now - Date.parse(iso)) / 86_400_000);
}

export function getReceipt(db: Db, ref: { saleId?: number; receiptNo?: number }, returnDays: number, now = Date.now()): Receipt {
  const s = db.get<{
    id: number; receipt_no: number; created_at: string; status: 'completed' | 'voided'; cashier: string; rep: string;
    customer_name: string; customer_phone: string; subtotal_fils: number; line_discount_fils: number; cart_discount_fils: number;
    total_fils: number; tax_fils: number;
  }>(
    `SELECT s.*, c.name AS cashier, r.name AS rep FROM sales s JOIN users c ON c.id = s.cashier_id JOIN users r ON r.id = s.rep_id
      WHERE ${ref.saleId ? 's.id = ?' : 's.receipt_no = ?'}`,
    ref.saleId ?? ref.receiptNo ?? 0,
  );
  if (!s) throw new AppError('not_found', 'No sale has that receipt number.');
  const lines = db.all<{
    id: number; name_en: string; name_ar: string; size: string; color: string; barcode: string; qty: number; list_price_fils: number;
    unit_price_fils: number; line_discount_fils: number; cart_discount_fils: number; line_total_fils: number; returned_qty: number;
  }>('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', s.id);
  const payments = db.all<{ method: PaymentMethod; amount_fils: number; tendered_fils: number; change_fils: number; code: string | null }>(
    'SELECT p.*, c.code FROM payments p LEFT JOIN credit_notes c ON c.id = p.credit_note_id WHERE p.sale_id = ? ORDER BY p.id',
    s.id,
  );
  return {
    id: s.id,
    receiptNo: s.receipt_no,
    createdAt: s.created_at,
    status: s.status,
    cashierName: s.cashier,
    repName: s.rep,
    customerName: s.customer_name,
    customerPhone: s.customer_phone,
    lines: lines.map((l) => ({
      id: l.id, nameEn: l.name_en, nameAr: l.name_ar, size: l.size, color: l.color, barcode: l.barcode, qty: l.qty,
      listPriceFils: l.list_price_fils, unitPriceFils: l.unit_price_fils, lineDiscountFils: l.line_discount_fils,
      cartDiscountFils: l.cart_discount_fils, totalFils: l.line_total_fils, returnedQty: l.returned_qty,
    })),
    subtotalFils: s.subtotal_fils,
    discountFils: s.line_discount_fils + s.cart_discount_fils,
    totalFils: s.total_fils,
    taxFils: s.tax_fils,
    payments: payments.map((p) => ({ method: p.method, amountFils: p.amount_fils, tenderedFils: p.tendered_fils, changeFils: p.change_fils, creditCode: p.code })),
    changeFils: payments.reduce((sum, p) => sum + p.change_fils, 0),
    returnDaysLeft: Math.max(0, returnDays - daysSince(s.created_at, now)),
  };
}

export function isPastReturnWindow(db: Db, saleId: number, returnDays: number, now = Date.now()): boolean {
  const s = db.get<{ created_at: string }>('SELECT created_at FROM sales WHERE id = ?', saleId);
  if (!s) throw new AppError('not_found', 'Sale not found.');
  return daysSince(s.created_at, now) > returnDays;
}

/** Cancels a whole sale made in the open shift: stock goes back, store credit is restored. */
export function voidSale(db: Db, actor: Actor, saleId: number): void {
  db.tx(() => {
    const shift = requireOpenShift(db);
    const s = db.get<{ shift_id: number; status: string; receipt_no: number }>('SELECT shift_id, status, receipt_no FROM sales WHERE id = ?', saleId);
    if (!s) throw new AppError('not_found', 'Sale not found.');
    if (s.status !== 'completed') throw new AppError('conflict', 'This sale is already cancelled.');
    if (s.shift_id !== shift.id) throw new AppError('conflict', 'Only sales from the current shift can be cancelled. Use a return instead.');
    if (db.get('SELECT 1 FROM refunds WHERE sale_id = ?', saleId)) throw new AppError('conflict', 'Part of this sale was already returned. Use a return instead.');
    for (const l of db.all<{ variant_id: number | null; qty: number; unit_cost_fils: number }>('SELECT variant_id, qty, unit_cost_fils FROM sale_items WHERE sale_id = ?', saleId)) {
      if (l.variant_id) applyMovement(db, actor, { variantId: l.variant_id, qtyChange: l.qty, reason: 'return', refType: 'void', refId: saleId, unitCostFils: l.unit_cost_fils });
    }
    for (const p of db.all<{ credit_note_id: number | null; amount_fils: number }>('SELECT credit_note_id, amount_fils FROM payments WHERE sale_id = ? AND credit_note_id IS NOT NULL', saleId)) {
      db.run('UPDATE credit_notes SET balance_fils = balance_fils + ? WHERE id = ?', p.amount_fils, p.credit_note_id);
    }
    db.run(`UPDATE sales SET status = 'voided', voided_at = ${NOW_SQL}, voided_by = ?, void_approver_id = ? WHERE id = ?`, actor.userId, actor.approverId ?? null, saleId);
    audit(db, actor, { action: 'sale.void', entity: 'sale', entityId: saleId, after: { receiptNo: s.receipt_no } });
  });
}

export interface RefundInput {
  saleId: number;
  items: { saleItemId: number; qty: number; restock: boolean }[];
  method: RefundMethod;
  reason: string;
}

export function createRefund(db: Db, actor: Actor, input: RefundInput, settings: SalesSettings): RefundResult {
  const items = Array.isArray(input.items) ? input.items.filter((i) => i.qty > 0) : [];
  if (items.length === 0) throw invalid('Choose what is being returned.');
  const method = input.method;
  if (!PAYMENT_METHODS.includes(method) || (method !== 'credit' && !settings.enabledMethods.includes(method))) throw invalid('Choose how to refund.');
  return db.tx(() => {
    const shift = requireOpenShift(db);
    const sale = db.get<{ status: string; customer_name: string; customer_phone: string }>('SELECT status, customer_name, customer_phone FROM sales WHERE id = ?', input.saleId);
    if (!sale) throw new AppError('not_found', 'Sale not found.');
    if (sale.status !== 'completed') throw new AppError('conflict', 'This sale was cancelled.');

    let total = 0;
    let cost = 0;
    const rows: { item: { id: number; variant_id: number | null; unit_cost_fils: number }; qty: number; amount: number; restock: boolean }[] = [];
    for (const it of items) {
      if (!Number.isSafeInteger(it.qty) || it.qty < 1) throw invalid('Return quantities must be whole numbers.');
      const line = db.get<{ id: number; variant_id: number | null; qty: number; returned_qty: number; line_total_fils: number; unit_cost_fils: number }>(
        'SELECT id, variant_id, qty, returned_qty, line_total_fils, unit_cost_fils FROM sale_items WHERE id = ? AND sale_id = ?',
        it.saleItemId,
        input.saleId,
      );
      if (!line) throw new AppError('not_found', 'That item is not on this receipt.');
      if (it.qty > line.qty - line.returned_qty) throw invalid('You cannot return more pieces than were bought.');
      const amount = refundShare(line.line_total_fils, line.qty, line.returned_qty, it.qty);
      total += amount;
      cost += line.unit_cost_fils * it.qty;
      rows.push({ item: line, qty: it.qty, amount, restock: Boolean(it.restock) });
      db.run('UPDATE sale_items SET returned_qty = returned_qty + ? WHERE id = ?', it.qty, line.id);
    }

    if (method === 'cash' && total > shiftReport(db, shift.id).expectedCashFils) {
      throw new AppError('conflict', 'There is not enough cash in the drawer for this refund. Refund to store credit or card instead.');
    }

    let creditId: number | null = null;
    let creditCode: string | null = null;
    if (method === 'credit' && total > 0) {
      creditCode = newCreditCode(db);
      creditId = db.run(
        'INSERT INTO credit_notes (code, amount_fils, balance_fils, customer_name, customer_phone) VALUES (?, ?, ?, ?, ?)',
        creditCode, total, total, sale.customer_name, sale.customer_phone,
      ).lastInsertRowid;
    }
    const refundNo = nextNumber(db, 'refund_seq');
    const { lastInsertRowid: refundId } = db.run(
      'INSERT INTO refunds (refund_no, sale_id, shift_id, user_id, approver_id, method, total_fils, cost_total_fils, credit_note_id, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      refundNo, input.saleId, shift.id, actor.userId, actor.approverId ?? null, method, total, cost, creditId, String(input.reason ?? '').trim().slice(0, 200),
    );
    for (const r of rows) {
      db.run('INSERT INTO refund_items (refund_id, sale_item_id, qty, amount_fils, restock) VALUES (?, ?, ?, ?, ?)', refundId, r.item.id, r.qty, r.amount, r.restock ? 1 : 0);
      if (r.restock && r.item.variant_id) {
        applyMovement(db, actor, { variantId: r.item.variant_id, qtyChange: r.qty, reason: 'return', refType: 'refund', refId: refundId, unitCostFils: r.item.unit_cost_fils });
      }
    }
    audit(db, actor, { action: 'refund.create', entity: 'refund', entityId: refundId, after: { refundNo, saleId: input.saleId, totalFils: total, method, reason: input.reason } });
    return { refundNo, totalFils: total, method, creditCode };
  });
}

// ---------- Held sales ----------

export function holdSale(db: Db, actor: Actor, label: string, cart: unknown): number {
  const json = JSON.stringify(cart ?? null);
  if (json.length > 200_000) throw invalid('This sale is too large to hold.');
  return db.tx(() => {
    const { lastInsertRowid: id } = db.run('INSERT INTO held_sales (user_id, label, cart_json) VALUES (?, ?, ?)', actor.userId, String(label ?? '').trim().slice(0, 60), json);
    audit(db, actor, { action: 'sale.hold', entity: 'held_sale', entityId: id });
    return id;
  });
}

export function listHeld(db: Db): HeldSale[] {
  return db
    .all<{ id: number; label: string; name: string; created_at: string; cart_json: string }>(
      'SELECT h.*, u.name FROM held_sales h JOIN users u ON u.id = h.user_id ORDER BY h.id',
    )
    .map((h) => {
      const cart = JSON.parse(h.cart_json) as { lines?: { qty?: number }[] } | null;
      return {
        id: h.id, label: h.label, userName: h.name, createdAt: h.created_at,
        itemCount: (cart?.lines ?? []).reduce((s, l) => s + (Number(l.qty) || 0), 0),
        cart,
      };
    });
}

export function resumeHeld(db: Db, id: number): unknown {
  return db.tx(() => {
    const h = db.get<{ cart_json: string }>('SELECT cart_json FROM held_sales WHERE id = ?', id);
    if (!h) throw new AppError('not_found', 'That held sale was already resumed.');
    db.run('DELETE FROM held_sales WHERE id = ?', id);
    return JSON.parse(h.cart_json);
  });
}

// ---------- Quick sale buttons ----------

export function listQuickButtons(db: Db, includeInactive = false): QuickButton[] {
  return db
    .all<{ id: number; label_en: string; label_ar: string; amount_fils: number; category_id: number | null; color: string; sort_order: number; is_active: number }>(
      `SELECT * FROM quick_buttons ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY sort_order, amount_fils, id`,
    )
    .map((q) => ({
      id: q.id, labelEn: q.label_en, labelAr: q.label_ar, amountFils: q.amount_fils, categoryId: q.category_id,
      color: q.color, sortOrder: q.sort_order, isActive: q.is_active === 1,
    }));
}

export function saveQuickButton(
  db: Db,
  actor: Actor,
  input: { id: number | null; labelEn: string; labelAr: string; amountFils: number; categoryId: number | null; color: string; sortOrder: number; isActive: boolean },
): void {
  const labelEn = String(input.labelEn ?? '').trim().slice(0, 24);
  const labelAr = String(input.labelAr ?? '').trim().slice(0, 24) || labelEn;
  if (!labelEn && !labelAr) throw invalid('Enter a label.');
  if (!Number.isSafeInteger(input.amountFils) || input.amountFils <= 0) throw invalid('The amount must be more than 0.');
  if (!/^#[0-9a-fA-F]{6}$/.test(String(input.color))) throw invalid('Choose a color.');
  db.tx(() => {
    if (input.categoryId && !db.get('SELECT 1 FROM categories WHERE id = ?', input.categoryId)) throw invalid('Category not found.');
    const values = [labelEn || labelAr, labelAr, input.amountFils, input.categoryId || null, input.color.toUpperCase(), Number(input.sortOrder) || 0, input.isActive ? 1 : 0] as const;
    if (input.id) {
      const r = db.run('UPDATE quick_buttons SET label_en = ?, label_ar = ?, amount_fils = ?, category_id = ?, color = ?, sort_order = ?, is_active = ? WHERE id = ?', ...values, input.id);
      if (r.changes === 0) throw new AppError('not_found', 'Button not found.');
    } else {
      db.run('INSERT INTO quick_buttons (label_en, label_ar, amount_fils, category_id, color, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)', ...values);
    }
    audit(db, actor, { action: 'settings.quick_buttons', entity: 'quick_button', entityId: input.id, after: { labelEn, amountFils: input.amountFils, isActive: input.isActive } });
  });
}

export function getRefundReceipt(db: Db, refundNo: number): RefundReceipt {
  const r = db.get<{ id: number; refund_no: number; created_at: string; receipt_no: number; name: string; method: PaymentMethod; total_fils: number; code: string | null; reason: string }>(
    `SELECT r.id, r.refund_no, r.created_at, s.receipt_no, u.name, r.method, r.total_fils, c.code, r.reason
       FROM refunds r JOIN sales s ON s.id = r.sale_id JOIN users u ON u.id = r.user_id LEFT JOIN credit_notes c ON c.id = r.credit_note_id
      WHERE r.refund_no = ?`,
    refundNo,
  );
  if (!r) throw new AppError('not_found', 'Return not found.');
  const lines = db.all<{ name_en: string; name_ar: string; size: string; color: string; qty: number; amount_fils: number }>(
    'SELECT i.name_en, i.name_ar, i.size, i.color, ri.qty, ri.amount_fils FROM refund_items ri JOIN sale_items i ON i.id = ri.sale_item_id WHERE ri.refund_id = ? ORDER BY ri.id',
    r.id,
  );
  return {
    refundNo: r.refund_no, createdAt: r.created_at, saleReceiptNo: r.receipt_no, userName: r.name, method: r.method,
    totalFils: r.total_fils, creditCode: r.code, reason: r.reason,
    lines: lines.map((l) => ({ nameEn: l.name_en, nameAr: l.name_ar, size: l.size, color: l.color, qty: l.qty, amountFils: l.amount_fils })),
  };
}
