import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, oldStockLevels, setupStore } from './helpers.ts';
import { ean13CheckDigit, isValidEan13 } from '../../src/main/services/barcodes.ts';
import { weightedCost } from '../../src/main/services/stock.ts';
import { parseCsv, toCsv } from '../../src/main/services/importExport.ts';
import type { ProductInput } from '../../src/shared/inventory.ts';

async function store() {
  const s = await setupStore();
  await ok(s.api.call('auth.login', { username: 'hosam', code: '1234' }));
  const cats = await ok(s.api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'T-shirts', nameAr: 'تيشيرتات', iconKey: 'tshirt', color: '#23408E', sortOrder: 0 }));
  const roles = await ok(s.api.call('roles.list', {}));
  await ok(s.api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(s.api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  await oldStockLevels(s.api);
  return { ...s, categoryId: cats[0].id };
}

function tee(categoryId: number, extra: Partial<ProductInput> = {}): ProductInput {
  return {
    categoryId,
    nameEn: 'Basic tee',
    nameAr: 'تيشيرت أساسي',
    type: 'Men',
    brand: 'Local',
    supplierId: null,
    notes: '',
    variants: [
      { id: null, size: 'S', color: 'Black', barcode: '', costFils: 4000, priceFils: 9000, reorderLevel: 2, openingQty: 10 },
      { id: null, size: 'M', color: 'Black', barcode: '6291041500213', costFils: 4000, priceFils: 9000, reorderLevel: 2, openingQty: 5 },
      { id: null, size: 'L', color: 'Black', barcode: '', costFils: 4000, priceFils: 9500, reorderLevel: 2 },
    ],
    ...extra,
  };
}

test('EAN-13 check digits', () => {
  assert.equal(ean13CheckDigit('629104150021'), 3);
  assert.ok(isValidEan13('6291041500213'));
  assert.ok(!isValidEan13('6291041500214'));
});

test('weighted average cost', () => {
  assert.equal(weightedCost(10, 5000, 10, 7000), 6000);
  assert.equal(weightedCost(0, 5000, 4, 7000), 7000);
  assert.equal(weightedCost(-3, 5000, 4, 7000), 7000);
  assert.equal(weightedCost(3, 1000, 1, 2000), 1250);
});

test('an item with sizes gets in-store barcodes and opening stock', async () => {
  const { api, categoryId, db } = await store();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const { product } = await ok(api.call('inv.product', { id }));
  assert.equal(product.variants.length, 3);
  const [s, m, l] = product.variants;
  assert.match(s.barcode, /^200\d{10}$/);
  assert.ok(isValidEan13(s.barcode));
  assert.equal(m.barcode, '6291041500213');
  assert.notEqual(s.barcode, l.barcode);
  assert.deepEqual([s.qtyOnHand, m.qtyOnHand, l.qtyOnHand], [10, 5, 0]);
  const opening = db.all<{ reason: string; qty_change: number }>("SELECT reason, qty_change FROM stock_movements ORDER BY id");
  assert.deepEqual(opening.map((x) => [x.reason, x.qty_change]), [['opening', 10], ['opening', 5]]);

  const found = await ok(api.call('inv.findBarcode', { barcode: '6291041500213' }));
  assert.equal(found?.size, 'M');
  assert.equal(await ok(api.call('inv.findBarcode', { barcode: '000' })), null);
});

test('duplicate sizes and barcodes are refused', async () => {
  const { api, categoryId } = await store();
  const dupSize = tee(categoryId);
  dupSize.variants[1].size = 'S';
  const r1 = await api.call('inv.saveProduct', { id: null, product: dupSize });
  assert.equal(!r1.ok && r1.error.code, 'invalid_input');

  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const clash = tee(categoryId, { nameEn: 'Other' });
  clash.variants = [{ id: null, size: 'XL', color: '', barcode: '6291041500213', costFils: 0, priceFils: 1000, reorderLevel: 0 }];
  const r2 = await api.call('inv.saveProduct', { id: null, product: clash });
  assert.equal(!r2.ok && r2.error.code, 'conflict');
});

test('receiving stock updates quantities and average cost', async () => {
  const { api, categoryId, db } = await store();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const { product } = await ok(api.call('inv.product', { id }));
  const s = product.variants[0];
  const sups = await ok(api.call('inv.saveSupplier', { id: null, name: 'Amman Textiles', phone: '065000000', notes: '', isActive: true }));
  await ok(api.call('inv.receive', {
    supplierId: sups[0].id, reference: 'INV-77', notes: '',
    lines: [{ variantId: s.id, qty: 10, unitCostFils: 6000 }],
  }));
  const after = (await ok(api.call('inv.product', { id }))).product.variants[0];
  assert.equal(after.qtyOnHand, 20);
  assert.equal(after.costFils, 5000);
  const p = db.get<{ total_cost_fils: number; reference: string }>('SELECT total_cost_fils, reference FROM purchases')!;
  assert.deepEqual({ ...p }, { total_cost_fils: 60000, reference: 'INV-77' });

  const bad = await api.call('inv.receive', { supplierId: null, reference: '', notes: '', lines: [{ variantId: s.id, qty: 0, unitCostFils: 1 }] });
  assert.equal(!bad.ok && bad.error.code, 'invalid_input');
});

test('adjustments are recorded as movements and cannot be edited', async () => {
  const { api, categoryId, db } = await store();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const v = (await ok(api.call('inv.product', { id }))).product.variants[0];
  assert.equal((await ok(api.call('inv.adjust', { variantId: v.id, reason: 'adjust', newQty: 8, note: 'Counted' }))).qtyOnHand, 8);
  assert.equal((await ok(api.call('inv.adjust', { variantId: v.id, reason: 'damaged', qty: 1, note: 'Torn' }))).qtyOnHand, 7);
  const moves = await ok(api.call('inv.movements', { variantId: v.id }));
  assert.deepEqual(moves.map((m) => [m.reason, m.qtyChange, m.qtyAfter]), [['damaged', -1, 7], ['adjust', -2, 8], ['opening', 10, 10]]);
  assert.equal(moves[0].userName, 'Hosam');
  assert.throws(() => db.run('UPDATE stock_movements SET qty_change = 99'), /append-only/);
  assert.throws(() => db.run('DELETE FROM stock_movements'), /append-only/);
});

test('sales reps never see cost prices and need approval to add items', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const list = await ok(api.call('inv.stock', {}));
  assert.equal(list.canSeeCost, false);
  assert.ok(list.rows.every((r) => r.costFils === null));
  assert.equal(list.total, 3);

  const needs = await api.call('inv.saveProduct', { id: null, product: tee(categoryId, { nameEn: 'Polo' }) });
  assert.equal(!needs.ok && needs.error.code, 'approval_required');
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId, { nameEn: 'Polo', variants: [{ id: null, size: 'M', color: '', barcode: '', costFils: 9999, priceFils: 1000, reorderLevel: 0 }] }), approvalCode: 'hosam:1234' }));
  // A rep cannot set cost, even with approval: new sizes start at cost 0 for the owner to fill in.
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  assert.equal((await ok(api.call('inv.product', { id }))).product.variants[0].costFils, 0);
});

test('a manager needs approval to change cost but not price', async () => {
  const { api, categoryId } = await store();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const { product } = await ok(api.call('inv.product', { id }));
  const input = (change: (v: ProductInput['variants'][number]) => void): ProductInput => {
    const variants = product.variants.map((v) => ({ id: v.id, size: v.size, color: v.color, barcode: v.barcode, costFils: v.costFils ?? 0, priceFils: v.priceFils, reorderLevel: v.reorderLevel }));
    change(variants[0]);
    return { ...tee(categoryId), variants };
  };
  await ok(api.call('inv.saveProduct', { id, product: input((v) => (v.priceFils = 8000)) }));
  const cost = await api.call('inv.saveProduct', { id, product: input((v) => { v.priceFils = 8000; v.costFils = 3000; }) });
  assert.equal(!cost.ok && cost.error.code, 'approval_required');
  await ok(api.call('inv.saveProduct', { id, product: input((v) => { v.priceFils = 8000; v.costFils = 3000; }), approvalCode: 'hosam:1234' }));
  assert.equal((await ok(api.call('inv.product', { id }))).product.variants[0].costFils, 3000);
});

test('privacy view cannot see costs or change inventory', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  const list = await api.call('inv.stock', {});
  assert.equal(!list.ok && list.error.code, 'denied', 'no item lists in the summary view');
  const r = await api.call('inv.saveProduct', { id: null, product: tee(categoryId, { nameEn: 'X' }), approvalCode: 'hosam:1234' });
  assert.equal(!r.ok && r.error.code, 'denied');
  const e = await api.call('inv.exportCsv', { approvalCode: 'hosam:1234' });
  assert.equal(!e.ok && e.error.code, 'denied');
});

test('a category with items cannot be archived; stock search and low-stock filter work', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const r = await api.call('inv.setCategoryActive', { id: categoryId, active: false });
  assert.equal(!r.ok && r.error.code, 'conflict');
  assert.equal((await ok(api.call('inv.stock', { search: 'أساسي' }))).total, 3);
  assert.equal((await ok(api.call('inv.stock', { search: '6291041500213' }))).total, 1);
  assert.equal((await ok(api.call('inv.stock', { lowStock: true }))).rows.map((x) => x.size).join(), 'L');
});

test('CSV parsing handles quotes, semicolons, BOM and Arabic', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.deepEqual(parseCsv('a;b\n1;قميص\n'), [['a', 'b'], ['1', 'قميص']]);
  assert.equal(toCsv([['=SUM(A1)', 'ok']]), '﻿"=SUM(A1)",ok\r\n');
});

test('import previews, creates new items and categories, and updates existing barcodes', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const csv = [
    'barcode,name_en,name_ar,category,type,brand,size,color,cost,price,qty,reorder_level',
    '6291041500213,Basic tee,تيشيرت أساسي,T-shirts,Men,Local,M,Black,4,10.5,99,3',
    ',Slim jeans,جينز,Jeans,Men,Levant,32,Blue,12,25,4,1',
    ',Slim jeans,جينز,Jeans,Men,Levant,34,Blue,12,25,6,1',
    ',,,Jeans,,,,,,5,,',
    ',Scarf,شال,Accessories,,,,,"1,5",abc,,',
  ].join('\n');
  const preview = await ok(api.call('inv.importPreview', { csv }));
  assert.equal(preview.creates, 2);
  assert.equal(preview.updates, 1);
  assert.equal(preview.errors, 2);
  assert.deepEqual(preview.newCategories, ['Jeans'], 'rows with errors do not add categories');

  await ok(api.call('inv.importApply', { csv }));
  const m = await ok(api.call('inv.findBarcode', { barcode: '6291041500213' }));
  assert.equal(m?.priceFils, 10500);
  assert.equal(m?.qtyOnHand, 5, 'quantities are not changed for existing barcodes');
  const jeans = await ok(api.call('inv.stock', { search: 'Slim jeans' }));
  assert.deepEqual(jeans.rows.map((r) => [r.size, r.qtyOnHand, r.costFils]), [['32', 4, 12000], ['34', 6, 12000]]);
  assert.equal(new Set(jeans.rows.map((r) => r.productId)).size, 1, 'sizes of one item are grouped');
  const cats = await ok(api.call('inv.categories', {}));
  assert.ok(cats.some((c) => c.nameEn === 'Jeans'));

  const exported = (await ok(api.call('inv.exportCsv', {}))).csv;
  assert.ok(exported.startsWith('﻿barcode,name_en'));
  assert.ok(exported.includes('Slim jeans'));
});

test('barcode drawing tables are well-formed', async () => {
  const { CODE128, EAN_TABLES, ean13Modules, code128Modules } = await import('../../src/shared/barcodeSvg.ts');
  for (let d = 0; d < 10; d++) {
    const flip = [...EAN_TABLES.L[d]].map((b) => (b === '1' ? '0' : '1')).join('');
    assert.equal(EAN_TABLES.R[d], flip, `R code of ${d} is the inverse of its L code`);
    assert.equal(EAN_TABLES.G[d], [...EAN_TABLES.R[d]].reverse().join(''), `G code of ${d} is its R code reversed`);
  }
  assert.equal(CODE128.length, 107);
  CODE128.forEach((w, i) => {
    const sum = [...w].reduce((s, d) => s + Number(d), 0);
    assert.equal(sum, i === 106 ? 13 : 11, `Code 128 symbol ${i}`);
  });
  assert.equal(new Set(CODE128).size, 107, 'every Code 128 symbol is different');
  const ean = ean13Modules('6291041500213')!;
  assert.equal(ean.length, 95);
  assert.equal(ean.slice(0, 10), '101' + '0010011', 'start guard, then digit 2 in L parity');
  assert.equal(ean.slice(45, 50), '01010', 'centre guard');
  assert.equal(ean13Modules('6291041500214'), null);
  assert.equal(ean13Modules('036000291452')!.length, 95, 'UPC-A is drawn as EAN-13');
  assert.equal(code128Modules('AB-12')!.length, 11 * (1 + 5 + 1) + 13);
});

test('staff who cannot see costs can receive stock without changing the average cost', async () => {
  const { api, categoryId } = await store();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const v = (await ok(api.call('inv.product', { id }))).product.variants[0];
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  await ok(api.call('inv.receive', { supplierId: null, reference: '', notes: '', lines: [{ variantId: v.id, qty: 10, unitCostFils: 0 }], approvalCode: 'hosam:1234' }));
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const after = (await ok(api.call('inv.product', { id }))).product.variants[0];
  assert.equal(after.qtyOnHand, 20);
  assert.equal(after.costFils, 4000);
});

test('an import without costs keeps existing costs', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  await ok(api.call('inv.importApply', { csv: 'barcode,name_en,category,price\n6291041500213,Basic tee,T-shirts,9.5\n' }));
  const m = await ok(api.call('inv.findBarcode', { barcode: '6291041500213' }));
  assert.equal(m?.priceFils, 9500);
  assert.equal(m?.costFils, 4000);
});

test('import needs price permission to change prices of existing items', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const roles = await ok(api.call('roles.list', {}));
  const manager = roles.find((r) => r.key === 'manager')!;
  await ok(api.call('roles.setLevel', { roleId: manager.id, action: 'inventory.import', level: 'allowed' }));
  await ok(api.call('roles.setLevel', { roleId: manager.id, action: 'product.edit_price', level: 'denied' }));
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const r = await api.call('inv.importApply', { csv: 'barcode,name_en,category,price\n6291041500213,Basic tee,T-shirts,1\n' });
  assert.equal(!r.ok && r.error.code, 'denied');
  // Same price: nothing to approve.
  await ok(api.call('inv.importApply', { csv: 'barcode,name_en,category,price\n6291041500213,Basic tee,T-shirts,9\n' }));
});

test('a category with sub-categories cannot be moved inside another', async () => {
  const { api, categoryId } = await store();
  const list = await ok(api.call('inv.saveCategory', { id: null, parentId: categoryId, nameEn: 'Graphic tees', nameAr: '', iconKey: 'tshirt', color: '#23408E', sortOrder: 1 }));
  const other = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'Tops', nameAr: '', iconKey: 'shirt', color: '#23408E', sortOrder: 2 }));
  const parent = list.find((c) => c.id === categoryId)!;
  const r = await api.call('inv.saveCategory', { ...parent, parentId: other.find((c) => c.nameEn === 'Tops')!.id });
  assert.equal(!r.ok && r.error.code, 'invalid_input');
});

test('generated barcodes are valid, unique and not already used', async () => {
  const { api, categoryId } = await store();
  await ok(api.call('inv.saveProduct', { id: null, product: tee(categoryId) }));
  const codes = await ok(api.call('inv.generateBarcodes', { count: 5 }));
  assert.equal(new Set(codes).size, 5);
  for (const c of codes) {
    assert.ok(isValidEan13(c));
    assert.equal(await ok(api.call('inv.findBarcode', { barcode: c })), null);
  }
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await ok(api.call('inv.generateBarcodes', { count: 1 }));
  assert.equal(rep.length, 1, 'reps may add items with approval, so they may generate barcodes');
});
