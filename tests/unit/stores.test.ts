// Two shops in one program: Assaf Sport is set up and used without signing in, and it shares
// nothing with Hosam Fashion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Api } from '../../src/main/api.ts';
import { claimStore, storeOf } from '../../src/main/services/stores.ts';
import { fakePlatform, memoryDb, ok, setupStore } from './helpers.ts';
import type { SaleInput } from '../../src/shared/sales.ts';

const RANGE = (() => {
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: day, to: day };
})();
const ASSAF = { storeName: 'Assaf Sport', storeNameAr: 'عساف سبورت', phone: '0791111111', language: 'ar' as const, ownerCode: '4321' };
const sale = (variantId: number, price: number): SaleInput => ({
  lines: [{ variantId, quickButtonId: null, qty: 1, unitPriceFils: price, discount: null }],
  payments: [{ method: 'cash', amountFils: price }],
  cartDiscount: null, repId: null, customerName: '', customerPhone: '', note: '',
});

async function assaf() {
  const db = memoryDb();
  claimStore(db, 'assaf');
  let logos = 0;
  const api = new Api(db, { ...fakePlatform, installBrandLogo: () => void logos++ });
  const status = await ok(api.call('setup.counter', ASSAF));
  return { db, api, status, logos: () => logos };
}

test('Assaf Sport sets up and opens its till without a username or PIN', async () => {
  const { api, status, logos } = await assaf();
  assert.equal(status.store, 'assaf');
  assert.equal(status.session?.roleKey, 'counter');
  assert.equal(status.settings.store.name, 'Assaf Sport');
  assert.equal(status.settings.appearance.themeId, 'assaf');
  assert.equal(logos(), 1, 'its black-and-white logo is put in place for receipts');
  await ok(api.call('auth.logout', undefined));
  const again = await ok(api.call('auth.counterLogin', undefined));
  assert.equal(again.session?.roleKey, 'counter');
  // The owner can still sign in fully.
  const owner = await ok(api.call('auth.login', { username: 'owner', code: '4321' }));
  assert.equal(owner.session?.isAdmin, true);
});

test('the counter sells freely; refunds, reports and settings need the owner’s PIN', async () => {
  const { api } = await assaf();
  const levels = await ok(api.call('access.levels', {
    actions: ['sale.create', 'product.create', 'refund.create', 'sale.void_sale', 'report.view_sales_totals', 'settings.store', 'product.delete', 'product.edit_price', 'payroll.manage', 'special_codes.manage'],
  }));
  assert.deepEqual(levels, {
    'sale.create': 'allowed', 'product.create': 'allowed', 'refund.create': 'approval', 'sale.void_sale': 'approval',
    'report.view_sales_totals': 'approval', 'settings.store': 'approval', 'product.delete': 'approval', 'product.edit_price': 'approval',
    'payroll.manage': 'denied', 'special_codes.manage': 'denied',
  });
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: { nameEn: 'Football', variants: [{ id: null, size: '', color: '', barcode: '', costFils: 5000, priceFils: 12000, reorderLevel: 0, openingQty: 5 }] } as never }));
  const vid = (await ok(api.call('inv.product', { id }))).product.variants[0].id;
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const r = await ok(api.call('sale.complete', { sale: sale(vid, 12000), tokens: [] }));
  const report = await api.call('report.sales', { range: RANGE });
  assert.equal(!report.ok && report.error.code, 'approval_required');
  const wrong = await api.call('report.sales', { range: RANGE, approvalCode: 'owner:0000' });
  assert.ok(!wrong.ok);
  assert.equal((await ok(api.call('report.sales', { range: RANGE, approvalCode: 'owner:4321' }))).summary.netFils, 12000);
  const voided = await api.call('sale.void', { saleId: r.id });
  assert.equal(!voided.ok && voided.error.code, 'approval_required');
  for (const m of ['payroll.people', 'summary.status'] as const) {
    const x = await api.call(m, {} as never);
    assert.equal(!x.ok && x.error.code, 'denied', m);
  }
});

test('the two shops share nothing', async () => {
  const hosam = await setupStore();
  await ok(hosam.api.call('auth.login', { username: 'hosam', code: '1234' }));
  const a = await assaf();
  await ok(a.api.call('inv.saveProduct', { id: null, product: { nameEn: 'Football', variants: [{ id: null, size: '', color: '', barcode: '', costFils: 0, priceFils: 12000, reorderLevel: 0, openingQty: 5 }] } as never }));
  assert.equal((await ok(hosam.api.call('inv.stock', {}))).total, 0);
  assert.equal((await ok(a.api.call('inv.stock', {}))).total, 1);
  assert.equal(storeOf(hosam.db), 'hosam');
  assert.equal(storeOf(a.db), 'assaf');
  // A database belongs to one shop for good.
  assert.throws(() => claimStore(a.db, 'hosam'));
  // Hosam Fashion never opens without a sign-in, and Assaf Sport can't use Hosam Fashion's setup.
  const counter = await hosam.api.call('auth.counterLogin', undefined);
  assert.equal(!counter.ok && counter.error.code, 'denied');
  const fresh = memoryDb();
  claimStore(fresh, 'assaf');
  const wrongSetup = await new Api(fresh, fakePlatform).call('setup.run', { storeName: 'x', storeNameAr: 'x', phone: '', language: 'en', adminName: 'x', adminCode: '1111' });
  assert.equal(!wrongSetup.ok && wrongSetup.error.code, 'denied');
});

test('a phone never opens the counter, and the owner PIN must be digits', async () => {
  const { db } = await assaf();
  const phone = new Api(db, fakePlatform, { device: 'remote' });
  const r = await phone.call('auth.counterLogin', undefined);
  assert.equal(!r.ok && r.error.code, 'denied');
  const db2 = memoryDb();
  claimStore(db2, 'assaf');
  const bad = await new Api(db2, fakePlatform).call('setup.counter', { ...ASSAF, ownerCode: 'abc' });
  assert.equal(!bad.ok && bad.error.code, 'invalid_input');
});

test('at the counter, receipts, past shifts, item sales, discounts and shop settings need the owner PIN', async () => {
  const { api } = await assaf();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: { nameEn: 'Cap', variants: [{ id: null, size: '', color: '', barcode: '', costFils: 0, priceFils: 5000, reorderLevel: 0, openingQty: 3 }] } as never }));
  const levels = await ok(api.call('access.levels', { actions: ['sale.discount_line', 'sale.discount_cart', 'storage.manage', 'settings.language'] }));
  assert.ok(Object.values(levels).every((l) => l === 'approval'));
  for (const [m, a] of [
    ['history.receipts', { range: RANGE }],
    ['shift.list', {}],
    ['inv.itemDetails', { productId: id }],
  ] as const) {
    const r = await api.call(m as 'shift.list', a as never);
    assert.equal(!r.ok && r.error.code, 'approval_required', m);
  }
  const list = await ok(api.call('history.receipts', { range: RANGE, approvalCode: 'owner:4321' }));
  assert.equal(list.all, true);
  await ok(api.call('history.receipts', { range: RANGE }));
  const status = await ok(api.call('app.status', undefined));
  const region = await api.call('settings.update', { key: 'region', value: { ...status.settings.region, currency: 'USD' } as never });
  assert.ok(!region.ok, 'the shop’s currency needs the owner');
  // Switching a size off through editing is removing it.
  const product = (await ok(api.call('inv.product', { id }))).product;
  const off = await api.call('inv.saveProduct', { id, product: { ...product, variants: product.variants.map((v) => ({ ...v, isActive: false })) } as never });
  assert.equal(!off.ok && off.error.code, 'approval_required');
});

test('signing out always ends the session, even if recording it fails', async () => {
  const { api, db } = await assaf();
  db.exec('CREATE TRIGGER no_end BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, "disk trouble"); END;');
  api.signOut();
  assert.equal((await ok(api.call('app.status', undefined))).session, null);
});
