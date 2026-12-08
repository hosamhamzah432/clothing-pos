import type { Db } from '../db/db.ts';
import { CSV_COLUMNS, type ImportPreview, type ImportRowResult } from '../../shared/inventory.ts';
import { formatMoney, parseMoney, DEFAULT_CURRENCY } from '../../shared/money.ts';
import { invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { cleanBarcode, nextInternalBarcode } from './barcodes.ts';
import { applyMovement } from './stock.ts';

// ---------- CSV ----------

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

/** Excel in Arabic or European locales saves CSV with semicolons. */
function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  return (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
}

function csvField(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number)[][]): string {
  // BOM so Excel opens Arabic text correctly.
  return '﻿' + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

// ---------- Export ----------

export function exportItemsCsv(db: Db, showCost: boolean): string {
  const rows = db.all<{
    barcode: string; name_en: string; name_ar: string; category: string; type: string; brand: string; size: string; color: string;
    cost_fils: number; price_fils: number; qty_on_hand: number; reorder_level: number;
  }>(
    `SELECT v.barcode, p.name_en, p.name_ar, c.name_en AS category, p.type, p.brand, v.size, v.color,
            v.cost_fils, v.price_fils, v.qty_on_hand, v.reorder_level
       FROM product_variants v JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id
      WHERE v.is_active = 1 AND p.is_active = 1
      ORDER BY c.name_en, p.name_en, v.id`,
  );
  const fmt = (f: number) => formatMoney(f, DEFAULT_CURRENCY, { withSymbol: false }).replace(/,/g, '');
  return toCsv([
    [...CSV_COLUMNS],
    ...rows.map((r) => [
      r.barcode, r.name_en, r.name_ar, r.category, r.type, r.brand, r.size, r.color,
      showCost ? fmt(r.cost_fils) : '', fmt(r.price_fils), r.qty_on_hand, r.reorder_level,
    ]),
  ]);
}

// ---------- Import ----------

interface ParsedRow {
  line: number;
  barcode: string | null;
  nameEn: string;
  nameAr: string;
  category: string;
  type: string;
  brand: string;
  size: string;
  color: string;
  /** Null when the file has no cost for this row: existing costs are kept, new items start at 0. */
  costFils: number | null;
  priceFils: number;
  qty: number;
  reorder: number;
  existingVariantId: number | null;
}

function analyse(db: Db, csv: string): { parsed: ParsedRow[]; results: ImportRowResult[]; newCategories: string[] } {
  const table = parseCsv(String(csv ?? ''));
  if (table.length < 2) throw invalid('The file has no item rows. The first row must be the column names.');
  if (table.length > 5001) throw invalid('Import up to 5,000 rows at a time.');
  const header = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const col = (name: string) => header.indexOf(name);
  for (const required of ['name_en', 'category', 'price']) {
    if (col(required) < 0 && !(required === 'name_en' && col('name_ar') >= 0)) {
      throw invalid(`The file needs a “${required}” column. Export your items once to get a file with the right columns.`);
    }
  }

  const categories = db.all<{ name_en: string; name_ar: string }>('SELECT name_en, name_ar FROM categories WHERE is_active = 1');
  const known = new Set(categories.flatMap((c) => [c.name_en.toLowerCase(), c.name_ar.toLowerCase()]));
  const newCategories = new Set<string>();
  const seenBarcodes = new Set<string>();
  const parsed: ParsedRow[] = [];
  const results: ImportRowResult[] = [];

  for (let i = 1; i < table.length; i++) {
    const r = table[i];
    const get = (name: string) => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');
    const line = i + 1;
    const fail = (message: string) => results.push({ line, ok: false, message });

    const rawBarcode = get('barcode');
    const barcode = rawBarcode ? cleanBarcode(rawBarcode) : null;
    if (rawBarcode && !barcode) { fail(`Barcode “${rawBarcode}” is not valid.`); continue; }
    if (barcode && seenBarcodes.has(barcode)) { fail(`Barcode ${barcode} appears twice in the file.`); continue; }
    if (barcode) seenBarcodes.add(barcode);

    const nameEn = get('name_en');
    const nameAr = get('name_ar');
    if (!nameEn && !nameAr) { fail('Name is missing.'); continue; }
    const category = get('category');
    if (!category) { fail('Category is missing.'); continue; }
    const price = parseMoney(get('price'));
    if (price === null || price < 0) { fail('Price is missing or not a number.'); continue; }
    const cost = get('cost') ? parseMoney(get('cost')) : null;
    if (get('cost') && (cost === null || cost < 0)) { fail('Cost is not a number.'); continue; }
    const qty = get('qty') ? Number(get('qty')) : 0;
    if (!Number.isSafeInteger(qty) || qty < 0) { fail('Quantity must be a whole number, 0 or more.'); continue; }
    const reorder = get('reorder_level') ? Number(get('reorder_level')) : 0;
    if (!Number.isSafeInteger(reorder) || reorder < 0) { fail('Reorder level must be a whole number, 0 or more.'); continue; }

    if (!known.has(category.toLowerCase())) newCategories.add(category);
    const existing = barcode ? db.get<{ id: number }>('SELECT id FROM product_variants WHERE barcode = ?', barcode) : undefined;
    parsed.push({
      line, barcode, nameEn, nameAr, category, type: get('type'), brand: get('brand'), size: get('size'), color: get('color'),
      costFils: cost, priceFils: price, qty, reorder, existingVariantId: existing?.id ?? null,
    });
    results.push({ line, ok: true, action: existing ? 'update' : 'create', barcode: barcode ?? undefined });
  }
  return { parsed, results, newCategories: [...newCategories] };
}

/** Whether applying this file would change prices or costs of existing items (for permission checks). */
export function importChanges(db: Db, csv: string): { price: boolean; cost: boolean } {
  const { parsed } = analyse(db, csv);
  let price = false;
  let cost = false;
  for (const row of parsed) {
    if (!row.existingVariantId) continue;
    const v = db.get<{ price_fils: number; cost_fils: number }>('SELECT price_fils, cost_fils FROM product_variants WHERE id = ?', row.existingVariantId)!;
    if (v.price_fils !== row.priceFils) price = true;
    if (row.costFils !== null && v.cost_fils !== row.costFils) cost = true;
  }
  return { price, cost };
}

export function previewImport(db: Db, csv: string): ImportPreview {
  const { results, newCategories } = analyse(db, csv);
  return {
    rows: results,
    creates: results.filter((r) => r.ok && r.action === 'create').length,
    updates: results.filter((r) => r.ok && r.action === 'update').length,
    errors: results.filter((r) => !r.ok).length,
    newCategories,
  };
}

/**
 * Imports the valid rows. Existing barcodes get their details and prices updated; quantities
 * are only used for new items (receive stock to add more to existing ones).
 */
export function applyImport(db: Db, actor: Actor, csv: string, opts: { keepCost: boolean }): ImportPreview {
  const preview = previewImport(db, csv);
  const { parsed } = analyse(db, csv);
  db.tx(() => {
    const categoryId = (name: string): number => {
      const found = db.get<{ id: number }>('SELECT id FROM categories WHERE is_active = 1 AND (lower(name_en) = lower(?) OR name_ar = ?)', name, name);
      if (found) return found.id;
      return db.run('INSERT INTO categories (name_en, name_ar) VALUES (?, ?)', name, name).lastInsertRowid;
    };
    const productIds = new Map<string, number>();
    for (const row of parsed) {
      const catId = categoryId(row.category);
      if (row.existingVariantId) {
        const v = db.get<{ product_id: number }>('SELECT product_id FROM product_variants WHERE id = ?', row.existingVariantId)!;
        db.run(
          'UPDATE products SET name_en = ?, name_ar = ?, category_id = ?, type = ?, brand = ? WHERE id = ?',
          row.nameEn || row.nameAr, row.nameAr || row.nameEn, catId, row.type, row.brand, v.product_id,
        );
        db.run('UPDATE product_variants SET size = ?, color = ?, price_fils = ?, reorder_level = ? WHERE id = ?', row.size, row.color, row.priceFils, row.reorder, row.existingVariantId);
        if (!opts.keepCost && row.costFils !== null) {
          db.run('UPDATE product_variants SET cost_fils = ? WHERE id = ?', row.costFils, row.existingVariantId);
        }
        continue;
      }
      const key = [catId, (row.nameEn || row.nameAr).toLowerCase(), row.type.toLowerCase(), row.brand.toLowerCase()].join('|');
      let productId = productIds.get(key);
      if (!productId) {
        productId = db.run(
          'INSERT INTO products (category_id, name_en, name_ar, type, brand) VALUES (?, ?, ?, ?, ?)',
          catId, row.nameEn || row.nameAr, row.nameAr || row.nameEn, row.type, row.brand,
        ).lastInsertRowid;
        productIds.set(key, productId);
      }
      const cost = opts.keepCost ? 0 : row.costFils ?? 0;
      const variantId = db.run(
        'INSERT INTO product_variants (product_id, size, color, barcode, cost_fils, price_fils, reorder_level) VALUES (?, ?, ?, ?, ?, ?, ?)',
        productId, row.size, row.color, row.barcode ?? nextInternalBarcode(db), cost, row.priceFils, row.reorder,
      ).lastInsertRowid;
      if (row.qty > 0) applyMovement(db, actor, { variantId, qtyChange: row.qty, reason: 'import', unitCostFils: cost });
    }
    audit(db, actor, { action: 'inventory.import', entity: 'inventory', after: { creates: preview.creates, updates: preview.updates, skipped: preview.errors } });
  });
  return preview;
}
