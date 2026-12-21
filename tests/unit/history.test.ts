// Receipts list, items sold, the Sold column and item details.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, setupStore } from './helpers.ts';
import type { SaleInput } from '../../src/shared/sales.ts';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const day = () => ({ from: today(), to: today() });
const sale = (lines: SaleInput['lines'], payments: SaleInput['payments'], repId: number | null = null): SaleInput => ({
  lines, payments, cartDiscount: null, repId, customerName: 'Rania', customerPhone: '0790000000', note: '',
});

async function shop() {
  const s = await setupStore();
  const { api } = s;
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'en', commissionBp: 0, code: '5555' }));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  const { id } = await ok(api.call('inv.saveProduct', {
    id: null,
    product: {
      nameEn: 'Shirt', nameAr: 'قميص',
      variants: [
        { id: null, size: 'M', color: 'Blue', barcode: '', costFils: 4000, priceFils: 10000, reorderLevel: 0, openingQty: 20 },
        { id: null, size: 'L', color: 'Blue', barcode: '', costFils: 4000, priceFils: 10000, reorderLevel: 0, openingQty: 10 },
      ],
    } as never,
  }));
  const product = (await ok(api.call('inv.product', { id }))).product;
  const [m, l] = product.variants;
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const line = (variantId: number, qty: number, price = 10000) => ({ variantId, quickButtonId: null, qty, unitPriceFils: price, discount: null });
  const a = await ok(api.call('sale.complete', { sale: sale([line(m.id, 3)], [{ method: 'cash', amountFils: 30000 }]), tokens: [] }));
  const b = await ok(api.call('sale.complete', { sale: sale([line(m.id, 1), line(l.id, 2)], [{ method: 'card', amountFils: 30000 }]), tokens: [] }));
  const omarId = (await ok(api.call('users.list', {}))).find((u) => u.name === 'Omar')!.id;
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  await ok(api.call('shift.current', undefined));
  const c = await ok(api.call('sale.complete', { sale: sale([line(l.id, 1)], [{ method: 'cash', amountFils: 10000 }], omarId), tokens: [] }));
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  // One shirt back from the first sale.
  const ra = await ok(api.call('sale.find', { receiptNo: a.receiptNo }));
  await ok(api.call('refund.create', { saleId: a.id, items: [{ saleItemId: ra.lines[0].id, qty: 1, restock: true }], method: 'cash', reason: '', exchange: false }));
  return { ...s, productId: id, m, l, a, b, c, omarId };
}

test('receipts for the day: totals, status, search and filters', async () => {
  const { api, a, b, c } = await shop();
  const list = await ok(api.call('history.receipts', { range: day() }));
  assert.equal(list.all, true);
  assert.deepEqual(list.rows.map((r) => r.receiptNo), [c.receiptNo, b.receiptNo, a.receiptNo], 'newest first');
  assert.equal(list.totals.receipts, 3);
  assert.equal(list.totals.salesFils, 70000);
  assert.equal(list.totals.refundsFils, 10000);
  assert.equal(list.totals.netFils, 60000);
  assert.deepEqual(list.totals.byMethod, [{ method: 'cash', salesFils: 40000 }, { method: 'card', salesFils: 30000 }]);
  const first = list.rows.find((r) => r.id === a.id)!;
  assert.equal(first.returned, 'partial');
  assert.equal(first.returnedFils, 10000);
  assert.deepEqual(first.methods, ['cash']);
  assert.equal((await ok(api.call('history.receipts', { range: day(), search: String(b.receiptNo) }))).rows.length, 1);
  assert.equal((await ok(api.call('history.receipts', { range: day(), method: 'card' }))).rows.length, 1);
  assert.equal((await ok(api.call('history.receipts', { range: day(), search: 'Shirt' }))).rows.length, 3);
  assert.equal((await ok(api.call('history.receipts', { range: day(), search: 'nobody' }))).rows.length, 0);
  const full = await ok(api.call('history.receipt', { saleId: a.id }));
  assert.equal(full.refunds.length, 1);
  assert.equal(full.receipt.lines[0].returnedQty, 1);
});

test('a sales rep sees only their own receipts unless approved', async () => {
  const { api, c } = await shop();
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const mine = await ok(api.call('history.receipts', { range: day() }));
  assert.equal(mine.all, false);
  assert.deepEqual(mine.rows.map((r) => r.id), [c.id]);
  assert.equal(mine.totals.salesFils, 10000, 'totals cover only their receipts');
  assert.deepEqual(mine.people, []);
  const other = await api.call('history.receipt', { saleId: c.id - 1 });
  assert.equal(!other.ok && other.error.code, 'not_found');
  const ask = await api.call('history.receipts', { range: day(), all: true });
  assert.equal(!ask.ok && ask.error.code, 'approval_required', 'asking for everyone’s receipts asks for approval');
  const approved = await ok(api.call('history.receipts', { range: day(), all: true, approvalCode: 'hosam:1234' }));
  assert.equal(approved.rows.length, 3);
  assert.equal((await ok(api.call('history.receipts', { range: day() }))).rows.length, 3, 'the approval holds until they sign out');
  await ok(api.call('history.receipt', { saleId: c.id - 1 }));
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  assert.equal((await ok(api.call('history.receipts', { range: day() }))).rows.length, 1, 'a new sign-in starts over');
  const bad = await api.call('history.receipts', { range: day(), all: true, approvalCode: 'hosam:0000' });
  assert.ok(!bad.ok);
});

test('items sold: every size/color, returns, profit only for those who may see it, grouped by item', async () => {
  const { api, m, l } = await shop();
  const r = await ok(api.call('history.itemsSold', { range: day() }));
  const rowM = r.rows.find((x) => x.key === `v${m.id}`)!;
  assert.deepEqual([rowM.soldQty, rowM.returnedQty, rowM.netQty, rowM.salesFils, rowM.avgPriceFils], [4, 1, 3, 30000, 10000]);
  assert.equal(rowM.profitFils, 30000 - 3 * 4000);
  const rowL = r.rows.find((x) => x.key === `v${l.id}`)!;
  assert.equal(rowL.netQty, 3);
  assert.deepEqual([r.totals.netQty, r.totals.salesFils], [6, 60000]);
  const g = await ok(api.call('history.itemsSold', { range: day(), grouped: true }));
  assert.equal(g.rows.length, 1);
  assert.equal(g.rows[0].nameEn, 'Shirt');
  assert.equal(g.rows[0].netQty, 6);
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const mgr = await ok(api.call('history.itemsSold', { range: day() }));
  assert.equal(mgr.totals.profitFils, null, 'managers don’t see profit by default');
  assert.ok(mgr.rows.every((x) => x.costFils === null && x.profitFils === null));
});

test('the Items list shows pieces sold since added and can sort by it', async () => {
  const { api, m, l } = await shop();
  const stock = await ok(api.call('inv.stock', { sort: 'sold', desc: true }));
  const sold = Object.fromEntries(stock.rows.map((r) => [r.variantId, r.soldQty]));
  assert.equal(sold[m.id], 3, '4 sold, 1 returned');
  assert.equal(sold[l.id], 3);
});

test('a voided sale doesn’t count as sold', async () => {
  const { api, b, m } = await shop();
  await ok(api.call('sale.void', { saleId: b.id }));
  const stock = await ok(api.call('inv.stock', {}));
  assert.equal(stock.rows.find((r) => r.variantId === m.id)!.soldQty, 2);
  const r = await ok(api.call('history.itemsSold', { range: day() }));
  assert.equal(r.rows.find((x) => x.key === `v${m.id}`)!.netQty, 2);
  const list = await ok(api.call('history.receipts', { range: day() }));
  assert.equal(list.rows.find((x) => x.id === b.id)!.status, 'voided');
  assert.equal(list.totals.voided, 1);
});

test('item details: batches, stock value, sales figures and months', async () => {
  const { api, productId, m } = await shop();
  await ok(api.call('inv.receive', { supplierId: null, reference: 'INV-7', notes: '', lines: [{ variantId: m.id, qty: 5, unitCostFils: 5000 }] }));
  const d = await ok(api.call('inv.itemDetails', { productId }));
  assert.equal(d.batches.length, 3, 'two opening stocks and one delivery');
  assert.equal(d.batches[0].kind, 'receive');
  assert.match(d.batches[0].note, /INV-7/);
  assert.deepEqual([d.sales.soldQty, d.sales.returnedQty, d.sales.netQty, d.sales.salesFils, d.sales.avgPriceFils], [7, 1, 6, 60000, 10000]);
  assert.equal(d.sales.profitFils, 60000 - 6 * 4000);
  assert.equal(d.sales.avgProfitFils, 6000);
  assert.equal(d.stock.shopUnits, 20 - 3 + 5 + 10 - 3);
  assert.equal(d.last30Qty, 6);
  assert.equal(d.monthly.length, 12);
  assert.equal(d.monthly[11].qty, 6);
  assert.equal(d.daysSinceLastSale, 0);
  assert.ok(d.sellThroughBp! > 0);
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('inv.itemDetails', { productId });
  assert.equal(!rep.ok && rep.error.code, 'denied', 'the stock room is the owner’s');
});

test('the summary account reaches none of it', async () => {
  const { api, productId } = await shop();
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  for (const [m, a] of [['history.receipts', { range: day() }], ['history.itemsSold', { range: day() }], ['inv.itemDetails', { productId }], ['history.receipt', { saleId: 1 }]] as const) {
    const r = await api.call(m as 'history.receipts', a as never);
    assert.equal(!r.ok && r.error.code, 'denied', m);
  }
});
