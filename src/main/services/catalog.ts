import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { Category, Product, ProductInput, SizePreset, StockRow, Supplier, Variant } from '../../shared/inventory.ts';
import { BUILTIN_SIZE_PRESETS } from '../../shared/inventory.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { cleanBarcode, nextInternalBarcode } from './barcodes.ts';
import { addToStorage, applyMovement } from './stock.ts';

const HEX = /^#[0-9a-fA-F]{6}$/;
const ICON_KEY = /^[a-z0-9_]{2,32}$/;

function text(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

// ---------------- Categories ----------------

export function listCategories(db: Db, includeArchived = false): Category[] {
  return db
    .all<{ id: number; parent_id: number | null; name_en: string; name_ar: string; icon_key: string; color: string; sort_order: number; is_active: number; product_count: number }>(
      `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) AS product_count
         FROM categories c ${includeArchived ? '' : 'WHERE c.is_active = 1'}
        ORDER BY c.sort_order, c.name_en, c.id`,
    )
    .map((c) => ({
      id: c.id, parentId: c.parent_id, nameEn: c.name_en, nameAr: c.name_ar, iconKey: c.icon_key, color: c.color,
      sortOrder: c.sort_order, isActive: c.is_active === 1, productCount: c.product_count,
    }));
}

export interface CategoryInput {
  id: number | null;
  parentId: number | null;
  nameEn: string;
  nameAr: string;
  iconKey: string;
  color: string;
  sortOrder: number;
}

/** The category for items saved without one (made the first time it's needed). */
function generalCategory(db: Db, actor: Actor): number {
  const r = db.get<{ id: number }>("SELECT id FROM categories WHERE name_en = 'General' AND parent_id IS NULL AND is_active = 1 ORDER BY id LIMIT 1");
  if (r) return r.id;
  return saveCategory(db, actor, { id: null, parentId: null, nameEn: 'General', nameAr: 'عام', iconKey: 'hanger', color: '#5B6770', sortOrder: 999 });
}

export function saveCategory(db: Db, actor: Actor, input: CategoryInput): number {
  const nameEn = text(input.nameEn, 60);
  const nameAr = text(input.nameAr, 60);
  if (!nameEn && !nameAr) throw invalid('Enter the category name in English or Arabic.');
  // Only the name is needed; a missing icon or color gets the defaults.
  const iconKey = ICON_KEY.test(String(input.iconKey ?? '')) ? String(input.iconKey) : 'tshirt';
  const color = HEX.test(String(input.color ?? '')) ? String(input.color) : '#23408E';
  input = { ...input, iconKey, color };
  const sortOrder = Number.isSafeInteger(input.sortOrder) ? input.sortOrder : 0;
  return db.tx(() => {
    if (input.parentId) {
      if (input.parentId === input.id) throw invalid('A category cannot be inside itself.');
      const parent = db.get<{ parent_id: number | null }>('SELECT parent_id FROM categories WHERE id = ?', input.parentId);
      if (!parent) throw invalid('Parent category not found.');
      if (parent.parent_id) throw invalid('Categories can only be one level deep.');
      if (input.id && db.get('SELECT 1 FROM categories WHERE parent_id = ? AND is_active = 1', input.id)) {
        throw invalid('This category has categories inside it, so it cannot go inside another one.');
      }
    }
    const values = [input.parentId || null, nameEn || nameAr, nameAr || nameEn, input.iconKey, input.color.toUpperCase(), sortOrder] as const;
    if (input.id) {
      const before = db.get('SELECT name_en, name_ar, icon_key, color, parent_id, sort_order FROM categories WHERE id = ?', input.id);
      if (!before) throw new AppError('not_found', 'Category not found.');
      db.run(
        `UPDATE categories SET parent_id = ?, name_en = ?, name_ar = ?, icon_key = ?, color = ?, sort_order = ?, updated_at = ${NOW_SQL} WHERE id = ?`,
        ...values,
        input.id,
      );
      audit(db, actor, { action: 'category.update', entity: 'category', entityId: input.id, before, after: { nameEn, nameAr, iconKey: input.iconKey, color: input.color } });
      return input.id;
    }
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO categories (parent_id, name_en, name_ar, icon_key, color, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      ...values,
    );
    audit(db, actor, { action: 'category.create', entity: 'category', entityId: id, after: { nameEn, nameAr, iconKey: input.iconKey } });
    return id;
  });
}

export function setCategoryActive(db: Db, actor: Actor, id: number, active: boolean): void {
  db.tx(() => {
    if (!active) {
      const n = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE category_id = ? AND is_active = 1', id)?.n ?? 0;
      if (n > 0) throw new AppError('conflict', 'Move or archive the items in this category first.');
      const kids = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM categories WHERE parent_id = ? AND is_active = 1', id)?.n ?? 0;
      if (kids > 0) throw new AppError('conflict', 'Archive the categories inside this one first.');
    }
    const r = db.run(`UPDATE categories SET is_active = ?, updated_at = ${NOW_SQL} WHERE id = ?`, active ? 1 : 0, id);
    if (r.changes === 0) throw new AppError('not_found', 'Category not found.');
    audit(db, actor, { action: active ? 'category.restore' : 'category.archive', entity: 'category', entityId: id });
  });
}

// ---------------- Suppliers ----------------

export function listSuppliers(db: Db): Supplier[] {
  return db
    .all<{ id: number; name: string; phone: string; notes: string; is_active: number }>('SELECT * FROM suppliers ORDER BY is_active DESC, name')
    .map((s) => ({ id: s.id, name: s.name, phone: s.phone, notes: s.notes, isActive: s.is_active === 1 }));
}

export function saveSupplier(db: Db, actor: Actor, input: { id: number | null; name: string; phone: string; notes: string; isActive: boolean }): number {
  const name = text(input.name, 80);
  if (!name) throw invalid('Enter the supplier’s name.');
  const phone = text(input.phone, 40);
  const notes = text(input.notes, 500);
  return db.tx(() => {
    if (input.id) {
      const r = db.run(`UPDATE suppliers SET name = ?, phone = ?, notes = ?, is_active = ?, updated_at = ${NOW_SQL} WHERE id = ?`, name, phone, notes, input.isActive ? 1 : 0, input.id);
      if (r.changes === 0) throw new AppError('not_found', 'Supplier not found.');
      audit(db, actor, { action: 'supplier.update', entity: 'supplier', entityId: input.id, after: { name, phone, isActive: input.isActive } });
      return input.id;
    }
    const { lastInsertRowid: id } = db.run('INSERT INTO suppliers (name, phone, notes) VALUES (?, ?, ?)', name, phone, notes);
    audit(db, actor, { action: 'supplier.create', entity: 'supplier', entityId: id, after: { name, phone } });
    return id;
  });
}

// ---------------- Size presets ----------------

export function listSizePresets(db: Db): SizePreset[] {
  const custom = db
    .all<{ id: number; name: string; values_json: string }>('SELECT * FROM size_presets ORDER BY name')
    .map((p) => ({ id: `custom-${p.id}`, nameEn: p.name, nameAr: p.name, values: JSON.parse(p.values_json) as string[], custom: true }));
  return [...BUILTIN_SIZE_PRESETS, ...custom];
}

export function saveSizePreset(db: Db, actor: Actor, input: { name: string; values: string[] }): void {
  const name = text(input.name, 40);
  if (!name) throw invalid('Enter a name for the size list.');
  const values = [...new Set((input.values ?? []).map((v) => text(v, 16)).filter(Boolean))];
  if (values.length === 0 || values.length > 60) throw invalid('Enter between 1 and 60 sizes.');
  db.tx(() => {
    const { lastInsertRowid: id } = db.run('INSERT INTO size_presets (name, values_json) VALUES (?, ?)', name, JSON.stringify(values));
    audit(db, actor, { action: 'size_preset.create', entity: 'size_preset', entityId: id, after: { name, values } });
  });
}

export function deleteSizePreset(db: Db, actor: Actor, id: string): void {
  const n = Number(String(id).replace(/^custom-/, ''));
  db.tx(() => {
    const r = db.run('DELETE FROM size_presets WHERE id = ?', n);
    if (r.changes === 0) throw new AppError('not_found', 'Size list not found.');
    audit(db, actor, { action: 'size_preset.delete', entity: 'size_preset', entityId: n });
  });
}

// ---------------- Products & variants ----------------

interface VariantDbRow {
  id: number; product_id: number; size: string; color: string; barcode: string; cost_fils: number; price_fils: number;
  qty_on_hand: number; qty_outside: number; reorder_level: number; is_active: number;
}

function toVariant(v: VariantDbRow, showCost: boolean): Variant {
  return {
    id: v.id, productId: v.product_id, size: v.size, color: v.color, barcode: v.barcode,
    costFils: showCost ? v.cost_fils : null, priceFils: v.price_fils, qtyOnHand: v.qty_on_hand,
    qtyOutside: v.qty_outside ?? 0, reorderLevel: v.reorder_level, isActive: v.is_active === 1,
  };
}

export function getProduct(db: Db, id: number, showCost: boolean): Product | undefined {
  const p = db.get<{ id: number; category_id: number; name_en: string; name_ar: string; type: string; brand: string; supplier_id: number | null; notes: string; is_active: number }>(
    'SELECT * FROM products WHERE id = ?',
    id,
  );
  if (!p) return undefined;
  const variants = db.all<VariantDbRow>('SELECT * FROM product_variants WHERE product_id = ? ORDER BY id', id).map((v) => toVariant(v, showCost));
  return {
    id: p.id, categoryId: p.category_id, nameEn: p.name_en, nameAr: p.name_ar, type: p.type, brand: p.brand,
    supplierId: p.supplier_id, notes: p.notes, isActive: p.is_active === 1, variants,
  };
}

export interface StockQuery {
  search?: string;
  categoryId?: number | null;
  lowStock?: boolean;
  /** Only items with units in the outside storage. */
  outside?: boolean;
  sort?: 'name' | 'qty' | 'sold' | 'price';
  desc?: boolean;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

export function listStock(db: Db, q: StockQuery, showCost: boolean): { rows: StockRow[]; total: number } {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!q.includeArchived) where.push('p.is_active = 1 AND v.is_active = 1');
  if (q.categoryId) {
    where.push('(p.category_id = ? OR p.category_id IN (SELECT id FROM categories WHERE parent_id = ?))');
    params.push(q.categoryId, q.categoryId);
  }
  if (q.lowStock) where.push('v.qty_on_hand <= v.reorder_level');
  if (q.outside) where.push('v.qty_outside > 0');
  const search = text(q.search, 80);
  if (search) {
    const like = '%' + search.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    where.push("(v.barcode = ? OR p.name_en LIKE ? ESCAPE '\\' OR p.name_ar LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\' OR p.type LIKE ? ESCAPE '\\')");
    params.push(search, like, like, like, like);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const from = 'FROM product_variants v JOIN products p ON p.id = v.product_id';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n ${from} ${whereSql}`, ...params)?.n ?? 0;
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
  const offset = Math.max(q.offset ?? 0, 0);
  // Pieces sold since the size/color was added, less those returned (voided sales don't count).
  const soldSql = `(SELECT COALESCE(SUM(i.qty - i.returned_qty), 0) FROM sale_items i JOIN sales s ON s.id = i.sale_id
                     WHERE i.variant_id = v.id AND s.status = 'completed')`;
  const dir = q.desc ? 'DESC' : 'ASC';
  const order =
    q.sort === 'sold' ? `sold_qty ${dir}, p.name_en, v.id`
    : q.sort === 'qty' ? `v.qty_on_hand ${dir}, p.name_en, v.id`
    : q.sort === 'price' ? `v.price_fils ${dir}, p.name_en, v.id`
    : `p.name_en ${dir}, p.id, v.id`;
  const rows = db.all<VariantDbRow & { category_id: number; name_en: string; name_ar: string; type: string; brand: string; p_active: number; sold_qty: number }>(
    `SELECT v.*, p.category_id, p.name_en, p.name_ar, p.type, p.brand, p.is_active AS p_active, ${soldSql} AS sold_qty ${from} ${whereSql}
      ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  return {
    total,
    rows: rows.map((r) => ({
      variantId: r.id, productId: r.product_id, categoryId: r.category_id, nameEn: r.name_en, nameAr: r.name_ar,
      type: r.type, brand: r.brand, size: r.size, color: r.color, barcode: r.barcode,
      costFils: showCost ? r.cost_fils : null, priceFils: r.price_fils, qtyOnHand: r.qty_on_hand, qtyOutside: r.qty_outside ?? 0,
      reorderLevel: r.reorder_level, isActive: r.is_active === 1 && r.p_active === 1, soldQty: r.sold_qty,
    })),
  };
}

export function findByBarcode(db: Db, barcode: string, showCost: boolean): StockRow | undefined {
  const code = cleanBarcode(barcode);
  if (!code) return undefined;
  const r = db.get<{ product_id: number }>('SELECT product_id FROM product_variants WHERE barcode = ?', code);
  if (!r) return undefined;
  return listStock(db, { search: code, includeArchived: true, limit: 500 }, showCost).rows.find((x) => x.barcode === code);
}

function money(v: unknown, label: string): number {
  if (!Number.isSafeInteger(v) || (v as number) < 0) throw invalid(`${label} must be 0 or more.`);
  return v as number;
}

/** What changed on existing sizes/colors, so the caller can check cost and price permissions. */
export function priceChanges(db: Db, productId: number | null, input: ProductInput): { cost: boolean; price: boolean } {
  let cost = false;
  let price = false;
  for (const v of input.variants ?? []) {
    if (!v.id || !productId) continue;
    const old = db.get<{ cost_fils: number; price_fils: number }>('SELECT cost_fils, price_fils FROM product_variants WHERE id = ? AND product_id = ?', v.id, productId);
    if (!old) continue;
    if (old.cost_fils !== v.costFils) cost = true;
    if (old.price_fils !== v.priceFils) price = true;
  }
  return { cost, price };
}

/**
 * Creates or updates an item with its sizes/colors. When the person cannot see costs,
 * pass keepCost so existing costs are kept and new ones start at 0.
 */
export function saveProduct(db: Db, actor: Actor, id: number | null, input: ProductInput, opts: { keepCost: boolean }): number {
  const nameEn = text(input.nameEn, 100);
  const nameAr = text(input.nameAr, 100);
  if (!nameEn && !nameAr) throw invalid('Enter the item name in English or Arabic.');
  // Only the name is needed: no sizes means one plain size, no category means "General".
  let variants = Array.isArray(input.variants) ? input.variants : [];
  if (variants.length === 0 && id === null) {
    variants = [{ id: null, size: '', color: '', barcode: '', costFils: 0, priceFils: 0, reorderLevel: 0, openingQty: 0 }];
  }
  if (variants.length === 0) throw invalid('Add at least one size or color.');
  if (!input.categoryId) input = { ...input, categoryId: generalCategory(db, actor) };
  if (variants.length > 300) throw invalid('An item can have up to 300 sizes and colors.');

  return db.tx(() => {
    if (!db.get('SELECT 1 FROM categories WHERE id = ? AND is_active = 1', input.categoryId)) throw invalid('Choose a category.');
    if (input.supplierId && !db.get('SELECT 1 FROM suppliers WHERE id = ?', input.supplierId)) throw invalid('Supplier not found.');
    const fields = [input.categoryId, nameEn || nameAr, nameAr || nameEn, text(input.type, 40), text(input.brand, 60), input.supplierId || null, text(input.notes, 1000)] as const;

    let productId: number;
    if (id) {
      if (!db.get('SELECT 1 FROM products WHERE id = ?', id)) throw new AppError('not_found', 'Item not found.');
      db.run(
        `UPDATE products SET category_id = ?, name_en = ?, name_ar = ?, type = ?, brand = ?, supplier_id = ?, notes = ?, updated_at = ${NOW_SQL} WHERE id = ?`,
        ...fields,
        id,
      );
      productId = id;
    } else {
      productId = db.run('INSERT INTO products (category_id, name_en, name_ar, type, brand, supplier_id, notes) VALUES (?, ?, ?, ?, ?, ?, ?)', ...fields).lastInsertRowid;
    }

    const seen = new Set<string>();
    for (const v of variants) {
      const size = text(v.size, 16);
      const color = text(v.color, 30);
      const key = `${size.toLowerCase()}|${color.toLowerCase()}`;
      if (seen.has(key)) throw invalid(`The size/color ${[size, color].filter(Boolean).join(' / ') || '(blank)'} is listed twice.`);
      seen.add(key);
      const price = money(v.priceFils ?? 0, 'Price');
      const reorder = Number.isSafeInteger(v.reorderLevel) && v.reorderLevel >= 0 ? v.reorderLevel : 0;
      let barcode = v.barcode ? cleanBarcode(v.barcode) : null;
      if (v.barcode && !barcode) throw invalid(`Barcode “${v.barcode}” has characters a scanner can’t produce.`);

      if (v.id) {
        const old = db.get<{ cost_fils: number }>('SELECT cost_fils FROM product_variants WHERE id = ? AND product_id = ?', v.id, productId);
        if (!old) throw new AppError('not_found', 'Size/color not found.');
        if (!barcode) barcode = nextInternalBarcode(db);
        const clash = db.get<{ id: number }>('SELECT id FROM product_variants WHERE barcode = ? AND id <> ?', barcode, v.id);
        if (clash) throw new AppError('conflict', `Barcode ${barcode} is already used by another item.`);
        const cost = opts.keepCost ? old.cost_fils : money(v.costFils ?? 0, 'Cost');
        db.run(
          `UPDATE product_variants SET size = ?, color = ?, barcode = ?, cost_fils = ?, price_fils = ?, reorder_level = ?, is_active = ?, updated_at = ${NOW_SQL} WHERE id = ?`,
          size, color, barcode, cost, price, reorder, v.isActive === false ? 0 : 1, v.id,
        );
      } else {
        if (!barcode) barcode = nextInternalBarcode(db);
        if (db.get('SELECT 1 FROM product_variants WHERE barcode = ?', barcode)) throw new AppError('conflict', `Barcode ${barcode} is already used by another item.`);
        const cost = opts.keepCost ? 0 : money(v.costFils ?? 0, 'Cost');
        const variantId = db.run(
          'INSERT INTO product_variants (product_id, size, color, barcode, cost_fils, price_fils, reorder_level) VALUES (?, ?, ?, ?, ?, ?, ?)',
          productId, size, color, barcode, cost, price, reorder,
        ).lastInsertRowid;
        const opening = v.openingQty ?? 0;
        if (!Number.isSafeInteger(opening) || opening < 0) throw invalid('Starting stock must be a whole number, 0 or more.');
        if (opening > 0) applyMovement(db, actor, { variantId, qtyChange: opening, reason: 'opening', unitCostFils: cost, refType: 'product', refId: productId });
        const outside = v.openingOutside ?? 0;
        if (!Number.isSafeInteger(outside) || outside < 0) throw invalid('Storage quantity must be a whole number, 0 or more.');
        if (outside > 0) addToStorage(db, actor, [{ variantId, qty: outside, unitCostFils: cost }], { useCurrentCost: true });
      }
    }
    audit(db, actor, {
      action: id ? 'product.update' : 'product.create',
      entity: 'product',
      entityId: productId,
      after: { nameEn, nameAr, categoryId: input.categoryId, variants: variants.length },
    });
    return productId;
  });
}

export function setProductActive(db: Db, actor: Actor, id: number, active: boolean): void {
  db.tx(() => {
    const r = db.run(`UPDATE products SET is_active = ?, updated_at = ${NOW_SQL} WHERE id = ?`, active ? 1 : 0, id);
    if (r.changes === 0) throw new AppError('not_found', 'Item not found.');
    audit(db, actor, { action: active ? 'product.restore' : 'product.archive', entity: 'product', entityId: id });
  });
}
