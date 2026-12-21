// Receipts list, items sold and item details. All figures are worked out here from the sales,
// returns and stock records; nothing is stored twice. Profit is sales less the tax inside them
// less cost, the same as the sales report.
import type { Db } from '../db/db.ts';
import { PAYMENT_METHODS, type PaymentMethod } from '../../shared/sales.ts';
import { addDays, dayOf, rangeBounds, startOfDay, type DateRange } from '../../shared/reports.ts';
import type { ItemBatch, ItemDetails, ItemsSold, ReceiptList, ReceiptListRow, ReceiptQuery, SoldRow } from '../../shared/history.ts';
import { AppError } from './errors.ts';

const MAX_RECEIPTS = 2000;
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ---------------------------------------------------------------- receipts

/**
 * Receipts made in a period, newest first. `ownUserId` limits them to receipts that person made or
 * was credited with (for people who may not see everyone's). Totals cover the whole period in that
 * scope; search and filters narrow the list only.
 */
export function listReceipts(db: Db, q: ReceiptQuery, ownUserId: number | null): ReceiptList {
  const { startIso, endIso } = rangeBounds(q.range);
  const scope = ownUserId === null ? '' : ' AND (s.cashier_id = ? OR s.rep_id = ?)';
  const scopeArgs = ownUserId === null ? [] : [ownUserId, ownUserId];

  const where: string[] = ['s.created_at >= ?', 's.created_at < ?'];
  const args: (string | number)[] = [startIso, endIso];
  const search = String(q.search ?? '').trim().slice(0, 60);
  if (search) {
    const n = /^\d+$/.test(search) ? Number(search) : null;
    where.push(`(${n !== null ? 's.receipt_no = ? OR ' : ''}s.customer_name LIKE ? ESCAPE '\\' OR s.customer_phone LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM sale_items i WHERE i.sale_id = s.id AND (i.name_en LIKE ? ESCAPE '\\' OR i.name_ar LIKE ? ESCAPE '\\' OR i.barcode = ?)))`);
    if (n !== null) args.push(n);
    args.push(like(search), like(search), like(search), like(search), search);
  }
  if (q.userId) {
    where.push('(s.cashier_id = ? OR s.rep_id = ?)');
    args.push(Number(q.userId), Number(q.userId));
  }
  if (q.method && (PAYMENT_METHODS as readonly string[]).includes(q.method)) {
    where.push('EXISTS (SELECT 1 FROM payments p WHERE p.sale_id = s.id AND p.method = ?)');
    args.push(q.method);
  }

  const raw = db.all<{
    id: number; receipt_no: number; created_at: string; cashier: string; rep: string; customer_name: string; items_count: number;
    total_fils: number; status: 'completed' | 'voided'; returned: number; qty: number; returned_qty: number; methods: string | null;
  }>(
    `SELECT s.id, s.receipt_no, s.created_at, c.name AS cashier, r.name AS rep, s.customer_name, s.items_count, s.total_fils, s.status,
            (SELECT COALESCE(SUM(f.total_fils), 0) FROM refunds f WHERE f.sale_id = s.id) AS returned,
            (SELECT COALESCE(SUM(i.qty), 0) FROM sale_items i WHERE i.sale_id = s.id) AS qty,
            (SELECT COALESCE(SUM(i.returned_qty), 0) FROM sale_items i WHERE i.sale_id = s.id) AS returned_qty,
            (SELECT group_concat(DISTINCT p.method) FROM payments p WHERE p.sale_id = s.id) AS methods
       FROM sales s JOIN users c ON c.id = s.cashier_id JOIN users r ON r.id = s.rep_id
      WHERE ${where.join(' AND ')}${scope}
      ORDER BY s.created_at DESC, s.id DESC LIMIT ${MAX_RECEIPTS}`,
    ...args,
    ...scopeArgs,
  );
  const rows: ReceiptListRow[] = raw.map((r) => ({
    id: r.id,
    receiptNo: r.receipt_no,
    createdAt: r.created_at,
    cashierName: r.cashier,
    repName: r.rep,
    customerName: r.customer_name,
    itemsCount: r.items_count,
    methods: (r.methods ?? '').split(',').filter(Boolean) as PaymentMethod[],
    totalFils: r.total_fils,
    status: r.status,
    returnedFils: r.returned,
    returned: r.returned_qty <= 0 ? 'none' : r.returned_qty >= r.qty ? 'full' : 'partial',
  }));

  const sums = db.get<{ n: number; total: number; voided: number }>(
    `SELECT SUM(s.status = 'completed') AS n, COALESCE(SUM(CASE WHEN s.status = 'completed' THEN s.total_fils END), 0) AS total,
            SUM(s.status = 'voided') AS voided
       FROM sales s WHERE s.created_at >= ? AND s.created_at < ?${scope}`,
    startIso,
    endIso,
    ...scopeArgs,
  )!;
  const refunds = db.get<{ total: number }>(
    `SELECT COALESCE(SUM(f.total_fils), 0) AS total FROM refunds f JOIN sales s ON s.id = f.sale_id
      WHERE f.created_at >= ? AND f.created_at < ?${scope}`,
    startIso,
    endIso,
    ...scopeArgs,
  )!.total;
  const pay = db.all<{ method: PaymentMethod; total: number }>(
    `SELECT p.method, SUM(p.amount_fils) AS total FROM payments p JOIN sales s ON s.id = p.sale_id
      WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ?${scope} GROUP BY p.method`,
    startIso,
    endIso,
    ...scopeArgs,
  );
  return {
    range: q.range,
    all: ownUserId === null,
    truncated: rows.length >= MAX_RECEIPTS,
    rows,
    totals: {
      receipts: sums.n ?? 0,
      voided: sums.voided ?? 0,
      salesFils: sums.total,
      refundsFils: refunds,
      netFils: sums.total - refunds,
      byMethod: PAYMENT_METHODS.map((method) => ({ method, salesFils: pay.find((p) => p.method === method)?.total ?? 0 })).filter((m) => m.salesFils > 0),
    },
    people: ownUserId === null ? db.all<{ id: number; name: string }>('SELECT id, name FROM users ORDER BY is_active DESC, name') : [],
  };
}

// ---------------------------------------------------------------- items sold

interface LineRow {
  variant_id: number | null; product_id: number | null; category_id: number | null; name_en: string; name_ar: string;
  pname_en: string | null; pname_ar: string | null; size: string; color: string; barcode: string;
  qty: number; amount: number; cost: number; sale_total: number; sale_tax: number; returned: number;
}

/** Every item sold in a period (sold, returned, net, sales, average price, cost and profit). */
export function itemsSold(db: Db, range: DateRange, opts: { grouped: boolean; profit: boolean }): ItemsSold {
  const { startIso, endIso } = rangeBounds(range);
  // Sales in the period, and returns made in the period (as negative lines), like the sales report.
  const lines = db.all<LineRow>(
    `SELECT i.variant_id, v.product_id, i.category_id, i.name_en, i.name_ar, p.name_en AS pname_en, p.name_ar AS pname_ar,
            i.size, i.color, i.barcode, i.qty, i.line_total_fils AS amount, i.qty * i.unit_cost_fils AS cost,
            s.total_fils AS sale_total, s.tax_fils AS sale_tax, 0 AS returned
       FROM sale_items i JOIN sales s ON s.id = i.sale_id
       LEFT JOIN product_variants v ON v.id = i.variant_id LEFT JOIN products p ON p.id = v.product_id
      WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ?
     UNION ALL
     SELECT i.variant_id, v.product_id, i.category_id, i.name_en, i.name_ar, p.name_en, p.name_ar,
            i.size, i.color, i.barcode, 0, -ri.amount_fils, -ri.qty * i.unit_cost_fils,
            s.total_fils, s.tax_fils, ri.qty
       FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id JOIN sale_items i ON i.id = ri.sale_item_id
       JOIN sales s ON s.id = i.sale_id
       LEFT JOIN product_variants v ON v.id = i.variant_id LEFT JOIN products p ON p.id = v.product_id
      WHERE r.created_at >= ? AND r.created_at < ?`,
    startIso,
    endIso,
    startIso,
    endIso,
  );
  const rows = new Map<string, SoldRow & { tax: number; cost: number }>();
  for (const l of lines) {
    const key = l.variant_id === null ? `q:${l.name_en}` : opts.grouped && l.product_id !== null ? `p${l.product_id}` : `v${l.variant_id}`;
    let r = rows.get(key);
    if (!r) {
      const whole = key.startsWith('p');
      r = {
        key,
        productId: l.product_id,
        categoryId: l.category_id,
        nameEn: whole ? l.pname_en ?? l.name_en : l.name_en,
        nameAr: whole ? l.pname_ar ?? l.name_ar : l.name_ar,
        size: whole ? '' : l.size,
        color: whole ? '' : l.color,
        barcode: whole ? '' : l.barcode,
        soldQty: 0, returnedQty: 0, netQty: 0, salesFils: 0, avgPriceFils: 0, costFils: null, profitFils: null, tax: 0, cost: 0,
      };
      rows.set(key, r);
    }
    r.soldQty += l.qty;
    r.returnedQty += l.returned;
    r.salesFils += l.amount;
    // Each line's tax share is rounded, exactly as the sales report does.
    r.tax += l.sale_total > 0 ? Math.round((l.amount * l.sale_tax) / l.sale_total) : 0;
    r.cost += l.cost;
  }
  const out: SoldRow[] = [...rows.values()].map(({ tax, cost, ...r }) => {
    const netQty = r.soldQty - r.returnedQty;
    return {
      ...r,
      netQty,
      avgPriceFils: netQty > 0 ? Math.round(r.salesFils / netQty) : 0,
      costFils: opts.profit ? cost : null,
      profitFils: opts.profit ? Math.round(r.salesFils - tax - cost) : null,
    };
  });
  out.sort((a, b) => b.netQty - a.netQty || b.salesFils - a.salesFils);
  const sum = (f: (r: SoldRow) => number) => out.reduce((a, r) => a + f(r), 0);
  const usedCats = new Set(out.map((r) => r.categoryId).filter((c): c is number => c !== null));
  return {
    range,
    grouped: opts.grouped,
    rows: out,
    totals: {
      soldQty: sum((r) => r.soldQty),
      returnedQty: sum((r) => r.returnedQty),
      netQty: sum((r) => r.netQty),
      salesFils: sum((r) => r.salesFils),
      costFils: opts.profit ? sum((r) => r.costFils ?? 0) : null,
      profitFils: opts.profit ? sum((r) => r.profitFils ?? 0) : null,
    },
    categories: db
      .all<{ id: number; name_en: string; name_ar: string }>('SELECT id, name_en, name_ar FROM categories ORDER BY name_en')
      .filter((c) => usedCats.has(c.id))
      .map((c) => ({ id: c.id, nameEn: c.name_en, nameAr: c.name_ar })),
  };
}

// ---------------------------------------------------------------- item details

const DAY_MS = 86_400_000;

export function itemDetails(db: Db, productId: number, canSeeCost: boolean, now = Date.now()): ItemDetails {
  const p = db.get<{ id: number; name_en: string; name_ar: string; created_at: string; c_en: string | null; c_ar: string | null }>(
    `SELECT p.id, p.name_en, p.name_ar, p.created_at, c.name_en AS c_en, c.name_ar AS c_ar
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?`,
    productId,
  );
  if (!p) throw new AppError('not_found', 'Item not found.');

  const vs = db.all<{ id: number; size: string; color: string; barcode: string; price_fils: number; cost_fils: number; qty_on_hand: number; qty_outside: number }>(
    'SELECT id, size, color, barcode, price_fils, cost_fils, qty_on_hand, qty_outside FROM product_variants WHERE product_id = ? ORDER BY id',
    productId,
  );
  const ids = vs.map((v) => v.id);
  const marks = ids.map(() => '?').join(',') || 'NULL';

  // Per size/color: sold, returned and money, from sales and from returns.
  const sold = new Map(
    db.all<{ variant_id: number; qty: number; amount: number; list: number; cost: number; tax: number }>(
      `SELECT i.variant_id, SUM(i.qty) AS qty, SUM(i.line_total_fils) AS amount, SUM(i.qty * i.list_price_fils) AS list,
              SUM(i.qty * i.unit_cost_fils) AS cost,
              SUM(CASE WHEN s.total_fils > 0 THEN ROUND(i.line_total_fils * s.tax_fils * 1.0 / s.total_fils) ELSE 0 END) AS tax
         FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE s.status = 'completed' AND i.variant_id IN (${marks}) GROUP BY i.variant_id`,
      ...ids,
    ).map((r) => [r.variant_id, r]),
  );
  const back = new Map(
    db.all<{ variant_id: number; qty: number; amount: number; cost: number; tax: number }>(
      `SELECT i.variant_id, SUM(ri.qty) AS qty, SUM(ri.amount_fils) AS amount, SUM(ri.qty * i.unit_cost_fils) AS cost,
              SUM(CASE WHEN s.total_fils > 0 THEN ROUND(ri.amount_fils * s.tax_fils * 1.0 / s.total_fils) ELSE 0 END) AS tax
         FROM refund_items ri JOIN sale_items i ON i.id = ri.sale_item_id JOIN sales s ON s.id = i.sale_id
        WHERE i.variant_id IN (${marks}) GROUP BY i.variant_id`,
      ...ids,
    ).map((r) => [r.variant_id, r]),
  );

  const variants = vs.map((v) => {
    const s = sold.get(v.id);
    const b = back.get(v.id);
    return {
      variantId: v.id,
      size: v.size,
      color: v.color,
      barcode: v.barcode,
      priceFils: v.price_fils,
      costFils: canSeeCost ? v.cost_fils : null,
      qtyOnHand: v.qty_on_hand,
      qtyOutside: v.qty_outside,
      soldQty: s?.qty ?? 0,
      returnedQty: b?.qty ?? 0,
      salesFils: (s?.amount ?? 0) - (b?.amount ?? 0),
    };
  });

  const total = (f: (x: { qty: number; amount: number; cost: number; tax: number }) => number, m: Map<number, { qty: number; amount: number; cost: number; tax: number }>) =>
    [...m.values()].reduce((a, x) => a + f(x), 0);
  const soldQty = total((x) => x.qty, sold);
  const returnedQty = total((x) => x.qty, back);
  const netQty = soldQty - returnedQty;
  const salesFils = total((x) => x.amount, sold) - total((x) => x.amount, back);
  const listFils = [...sold.values()].reduce((a, x) => a + x.list, 0);
  const profit = Math.round(salesFils - (total((x) => x.tax, sold) - total((x) => x.tax, back)) - (total((x) => x.cost, sold) - total((x) => x.cost, back)));
  const netBeforeTax = salesFils - (total((x) => x.tax, sold) - total((x) => x.tax, back));

  const firstLast = db.get<{ first: string | null; last: string | null }>(
    `SELECT MIN(s.created_at) AS first, MAX(s.created_at) AS last FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND i.variant_id IN (${marks})`,
    ...ids,
  )!;

  // The last 12 months, by the shop's calendar.
  const today = dayOf(new Date(now));
  const firstMonth = startOfDay(`${addMonths(today.slice(0, 7), -11)}-01`).toISOString();
  const recent = db.all<{ at: string; qty: number }>(
    `SELECT s.created_at AS at, i.qty AS qty FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND i.variant_id IN (${marks}) AND s.created_at >= ?
     UNION ALL
     SELECT r.created_at, -ri.qty FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id JOIN sale_items i ON i.id = ri.sale_item_id
      WHERE i.variant_id IN (${marks}) AND r.created_at >= ?`,
    ...ids,
    firstMonth,
    ...ids,
    firstMonth,
  );
  const months = Array.from({ length: 12 }, (_, k) => addMonths(today.slice(0, 7), k - 11));
  const byMonth = new Map(months.map((m) => [m, 0]));
  const since30 = startOfDay(addDays(today, -29)).getTime();
  let last30Qty = 0;
  for (const r of recent) {
    const m = dayOf(new Date(r.at)).slice(0, 7);
    if (byMonth.has(m)) byMonth.set(m, byMonth.get(m)! + r.qty);
    if (Date.parse(r.at) >= since30) last30Qty += r.qty;
  }

  // Where the stock came from: opening stock, deliveries, imports, the outside storage.
  const users = new Map(db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]));
  const label = new Map(vs.map((v) => [v.id, [v.size, v.color].filter(Boolean).join(' · ')]));
  const batches: ItemBatch[] = [
    ...db.all<{ at: string; variant_id: number; qty_change: number; reason: string; ref_type: string | null; unit_cost_fils: number; note: string; user_id: number | null; supplier: string | null; reference: string | null }>(
      `SELECT m.at, m.variant_id, m.qty_change, m.reason, m.ref_type, m.unit_cost_fils, m.note, m.user_id,
              su.name AS supplier, pu.reference AS reference
         FROM stock_movements m
         LEFT JOIN purchases pu ON m.ref_type = 'purchase' AND pu.id = m.ref_id
         LEFT JOIN suppliers su ON su.id = pu.supplier_id
        WHERE m.variant_id IN (${marks}) AND m.reason IN ('opening','receive','import') AND m.qty_change > 0`,
      ...ids,
    ).map((m) => ({
      at: m.at,
      kind: (m.ref_type === 'outside_storage' ? 'from_storage' : m.reason) as ItemBatch['kind'],
      variantLabel: label.get(m.variant_id) ?? '',
      qty: m.qty_change,
      unitCostFils: canSeeCost ? m.unit_cost_fils : null,
      note: [m.supplier, m.reference, m.note].filter(Boolean).join(' · '),
      userName: m.user_id ? users.get(m.user_id) ?? null : null,
    })),
    ...db.all<{ at: string; variant_id: number; qty_change: number; unit_cost_fils: number; note: string; user_id: number | null }>(
      `SELECT at, variant_id, qty_change, unit_cost_fils, note, user_id FROM storage_movements WHERE variant_id IN (${marks}) AND reason = 'add'`,
      ...ids,
    ).map((m) => ({
      at: m.at,
      kind: 'into_storage' as const,
      variantLabel: label.get(m.variant_id) ?? '',
      qty: m.qty_change,
      unitCostFils: canSeeCost ? m.unit_cost_fils : null,
      note: m.note,
      userName: m.user_id ? users.get(m.user_id) ?? null : null,
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const shopUnits = vs.reduce((a, v) => a + Math.max(v.qty_on_hand, 0), 0);
  const outsideUnits = vs.reduce((a, v) => a + v.qty_outside, 0);
  return {
    productId: p.id,
    nameEn: p.name_en,
    nameAr: p.name_ar,
    categoryNameEn: p.c_en ?? '',
    categoryNameAr: p.c_ar ?? '',
    createdAt: p.created_at,
    canSeeCost,
    variants,
    batches,
    stock: {
      shopUnits,
      outsideUnits,
      costFils: canSeeCost ? vs.reduce((a, v) => a + (Math.max(v.qty_on_hand, 0) + v.qty_outside) * v.cost_fils, 0) : null,
      retailFils: vs.reduce((a, v) => a + (Math.max(v.qty_on_hand, 0) + v.qty_outside) * v.price_fils, 0),
    },
    sales: {
      soldQty,
      returnedQty,
      netQty,
      salesFils,
      avgPriceFils: netQty > 0 ? Math.round(salesFils / netQty) : 0,
      avgDiscountFils: soldQty > 0 ? Math.max(0, Math.round((listFils - total((x) => x.amount, sold)) / soldQty)) : 0,
      profitFils: canSeeCost ? profit : null,
      avgProfitFils: canSeeCost && netQty > 0 ? Math.round(profit / netQty) : null,
      marginBp: canSeeCost && netBeforeTax > 0 ? Math.round((profit * 10000) / netBeforeTax) : null,
    },
    firstSaleAt: firstLast.first,
    lastSaleAt: firstLast.last,
    daysSinceLastSale: firstLast.last ? Math.max(0, Math.round((startOfDay(today).getTime() - startOfDay(dayOf(new Date(firstLast.last))).getTime()) / DAY_MS)) : null,
    last30Qty,
    sellThroughBp: netQty + shopUnits + outsideUnits > 0 ? Math.round((Math.max(netQty, 0) * 10000) / (Math.max(netQty, 0) + shopUnits + outsideUnits)) : null,
    daysOfStock: last30Qty > 0 ? Math.round(shopUnits / (last30Qty / 30)) : null,
    monthly: months.map((m) => ({ month: m, qty: byMonth.get(m) ?? 0 })),
  };
}

function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const k = y * 12 + (m - 1) + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
}
