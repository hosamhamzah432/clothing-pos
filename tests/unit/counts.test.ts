import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, oldStockLevels, setupStore } from './helpers.ts';

async function store() {
  const s = await setupStore();
  const { api } = s;
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const cats = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'Jeans', nameAr: 'جينز', iconKey: 'jeans', color: '#1F2A4D', sortOrder: 0 }));
  const cats2 = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'Shoes', nameAr: 'أحذية', iconKey: 'shoes', color: '#4E5D23', sortOrder: 1 }));
  const jeansId = cats[0].id;
  const shoesId = cats2.find((c) => c.nameEn === 'Shoes')!.id;
  const mk = (categoryId: number, name: string, variants: [string, string, number][]) =>
    ok(api.call('inv.saveProduct', { id: null, product: { categoryId, nameEn: name, nameAr: '', type: '', brand: '', supplierId: null, notes: '',
      variants: variants.map(([size, barcode, qty]) => ({ id: null, size, color: '', barcode, costFils: 10000, priceFils: 25000, reorderLevel: 0, openingQty: qty })) } }));
  await mk(jeansId, 'Slim jeans', [['30', '1111111111116', 5], ['32', '2222222222222', 3]]);
  await mk(shoesId, 'Runner', [['42', '3333333333333', 2]]);
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'en', commissionBp: 0, code: '5555' }));
  await oldStockLevels(api);
  return { ...s, jeansId, shoesId };
}

test('a full count finds missing and extra pieces and corrects stock', async () => {
  const { api, db } = await store();
  const { id } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: 'Year end' }));
  for (let i = 0; i < 4; i++) await ok(api.call('count.scan', { id, barcode: '1111111111116' }));
  await ok(api.call('count.set', { id, variantId: db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '2222222222222'")!.id, qty: 5 }));
  const view = await ok(api.call('count.get', { id, filter: 'all' }));
  assert.equal(view.summary.lines, 3);
  assert.equal(view.summary.counted, 2);
  assert.equal(view.summary.differences, 2);
  assert.equal(view.summary.missingUnits, 1);
  assert.equal(view.summary.extraUnits, 2);
  assert.equal(view.summary.varianceCostFils, 10000);
  assert.deepEqual((await ok(api.call('count.get', { id, filter: 'uncounted' }))).lines.map((l) => l.barcode), ['3333333333333']);

  // Leave the shoes uncounted: they keep their stock.
  await ok(api.call('count.apply', { id, uncountedAsZero: false }));
  const qty = (code: string) => db.get<{ q: number }>('SELECT qty_on_hand AS q FROM product_variants WHERE barcode = ?', code)!.q;
  assert.deepEqual([qty('1111111111116'), qty('2222222222222'), qty('3333333333333')], [4, 5, 2]);
  const moves = db.all<{ reason: string; qty_change: number }>("SELECT reason, qty_change FROM stock_movements WHERE reason = 'count' ORDER BY id");
  assert.deepEqual(moves.map((m) => m.qty_change), [-1, 2]);
  const closed = await api.call('count.scan', { id, barcode: '1111111111116' });
  assert.equal(!closed.ok && closed.error.code, 'conflict');
});

test('uncounted items can be treated as zero', async () => {
  const { api, db } = await store();
  const { id } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));
  await ok(api.call('count.apply', { id, uncountedAsZero: true }));
  assert.equal(db.get<{ s: number }>('SELECT SUM(qty_on_hand) AS s FROM product_variants')!.s, 0);
});

test('a category count only covers that category, and only one count runs at a time', async () => {
  const { api, jeansId } = await store();
  const { id } = await ok(api.call('count.start', { scope: 'category', categoryId: jeansId, note: '' }));
  assert.equal((await ok(api.call('count.get', { id, filter: 'all' }))).lines.length, 2);
  const shoe = await api.call('count.scan', { id, barcode: '3333333333333' });
  assert.equal(!shoe.ok && shoe.error.code, 'not_found');
  const second = await api.call('count.start', { scope: 'full', categoryId: null, note: '' });
  assert.equal(!second.ok && second.error.code, 'conflict');
  await ok(api.call('count.cancel', { id }));
  await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));
});

test('stock changes during a count are neither lost nor counted twice', async () => {
  const { api, db } = await store();
  const qty = (id: number) => db.get<{ q: number }>('SELECT qty_on_hand AS q FROM product_variants WHERE id = ?', id)!.q;
  const a = db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '1111111111116'")!.id; // 5 in stock
  const b = db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '2222222222222'")!.id; // 3 in stock
  const { id } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));

  // A: one piece leaves before A is counted; the shelf then holds 4 and 4 are counted.
  await ok(api.call('inv.adjust', { variantId: a, reason: 'damaged', qty: 1, note: 'before counting' }));
  await ok(api.call('count.set', { id, variantId: a, qty: 4 }));
  // B: counted correctly at 3; then one piece leaves after counting.
  await ok(api.call('count.set', { id, variantId: b, qty: 3 }));
  await ok(api.call('inv.adjust', { variantId: b, reason: 'damaged', qty: 1, note: 'after counting' }));

  const view = await ok(api.call('count.get', { id, filter: 'differences' }));
  assert.equal(view.lines.length, 0, 'nothing is really missing');
  await ok(api.call('count.apply', { id, uncountedAsZero: false }));
  assert.equal(qty(a), 4);
  assert.equal(qty(b), 2);
});

test('blind counters do not see the differences of a count in progress in the list', async () => {
  const { api } = await store();
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('roles.setLevel', { roleId: roles.find((r) => r.key === 'manager')!.id, action: 'stock.count_apply', level: 'denied' }));
  const { id } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));
  await ok(api.call('count.set', { id, variantId: 1, qty: 0 }));
  assert.equal((await ok(api.call('count.list', undefined)))[0].missingUnits, 5);
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const list = await ok(api.call('count.list', undefined));
  assert.deepEqual([list[0].missingUnits, list[0].extraUnits, list[0].differences, list[0].varianceCostFils], [0, 0, 0, null]);
});

test('managers count blind; applying needs approval; reps and privacy view have no access', async () => {
  const { api } = await store();
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const { id } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));
  await ok(api.call('count.scan', { id, barcode: '1111111111116' }));
  const view = await ok(api.call('count.get', { id, filter: 'differences' }));
  assert.equal(view.canApply, true, 'apply is "needs approval" for managers, which still shows expected quantities');
  const apply = await api.call('count.apply', { id, uncountedAsZero: false });
  assert.equal(!apply.ok && apply.error.code, 'approval_required');
  await ok(api.call('count.apply', { id, uncountedAsZero: false, approvalCode: 'hosam:1234' }));

  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('count.list', undefined);
  assert.equal(!rep.ok && rep.error.code, 'denied');

  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  const manager = roles.find((r) => r.key === 'manager')!;
  await ok(api.call('roles.setLevel', { roleId: manager.id, action: 'stock.count_apply', level: 'denied' }));
  const { id: id2 } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const blind = await ok(api.call('count.get', { id: id2, filter: 'differences' }));
  assert.equal(blind.canApply, false);
  assert.ok(blind.lines.every((l) => l.expectedQty === null && l.varianceQty === null), 'blind count hides expected quantities');
  assert.equal(blind.lines.length, 3, 'the differences filter is ignored in a blind count');

  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  const privacy = await api.call('count.list', undefined);
  assert.equal(!privacy.ok && privacy.error.code, 'denied');
});
