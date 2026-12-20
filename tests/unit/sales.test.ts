import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, setupStore } from './helpers.ts';
import { priceCart, refundShare, type SaleInput } from '../../src/shared/sales.ts';

async function store() {
  const s = await setupStore();
  const { api, db } = s;
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const cats = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'Shirts', nameAr: 'قمصان', iconKey: 'shirt', color: '#23408E', sortOrder: 0 }));
  await ok(api.call('inv.saveProduct', { id: null, product: { categoryId: cats[0].id, nameEn: 'Oxford shirt', nameAr: 'قميص', type: '', brand: '', supplierId: null, notes: '',
    variants: [
      { id: null, size: 'M', color: 'Blue', barcode: '1000000000009', costFils: 7000, priceFils: 16000, reorderLevel: 0, openingQty: 10 },
      { id: null, size: 'L', color: 'Blue', barcode: '1000000000016', costFils: 7000, priceFils: 16000, reorderLevel: 0, openingQty: 1 },
    ] } }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 200, code: '5555' }));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  const m = db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '1000000000009'")!.id;
  const l = db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '1000000000016'")!.id;
  return { ...s, m, l };
}

const sale = (lines: SaleInput['lines'], payments: SaleInput['payments'], extra: Partial<SaleInput> = {}): SaleInput => ({
  lines, payments, cartDiscount: null, repId: null, customerName: '', customerPhone: '', note: '', ...extra,
});
const line = (variantId: number, qty = 1, unitPriceFils = 16000, discount: SaleInput['lines'][number]['discount'] = null) => ({ variantId, quickButtonId: null, qty, unitPriceFils, discount });

test('cart pricing shares the cart discount exactly and reports the largest discount', () => {
  const p = priceCart([{ unitPriceFils: 10000, qty: 1, discount: null }, { unitPriceFils: 3333, qty: 3, discount: { kind: 'pct', value: 1000 } }], { kind: 'amount', value: 1001 }, 1600);
  assert.equal(p.subtotal, 19999);
  assert.equal(p.lineDiscount, 1000);
  assert.equal(p.cartDiscount, 1001);
  assert.equal(p.lines.reduce((s, l) => s + l.cartDiscount, 0), 1001);
  assert.equal(p.total, 19999 - 1000 - 1001);
  assert.equal(p.tax, Math.round((p.total * 1600) / 11600));
  assert.equal(p.maxDiscountPct, 10, 'a 10% discount counts as 10% even after rounding to whole fils');
  assert.equal(priceCart([{ unitPriceFils: 7, qty: 1, discount: { kind: 'pct', value: 1000 } }], null).maxDiscountPct, 10);
  assert.equal(priceCart([{ unitPriceFils: 8000, qty: 1, discount: { kind: 'amount', value: 2000 } }], null).maxDiscountPct, 25);
  const free = priceCart([{ unitPriceFils: 500, qty: 1, discount: { kind: 'amount', value: 999 } }], { kind: 'pct', value: 5000 });
  assert.equal(free.total, 0, 'discounts never go below zero');
});

test('refund shares add up to the line total', () => {
  const parts = [refundShare(10000, 3, 0, 1), refundShare(10000, 3, 1, 1), refundShare(10000, 3, 2, 1)];
  assert.equal(parts.reduce((a, b) => a + b, 0), 10000);
  assert.equal(refundShare(10000, 3, 0, 3), 10000);
});

test('a sale needs an open shift, takes stock, and gives change', async () => {
  const { api, db, m } = await store();
  const noShift = await api.call('sale.complete', { sale: sale([line(m)], [{ method: 'cash', amountFils: 16000, tenderedFils: 20000 }]), tokens: [] });
  assert.equal(!noShift.ok && noShift.error.code, 'conflict');
  await ok(api.call('shift.open', { openingCashFils: 50000 }));
  const r = await ok(api.call('sale.complete', { sale: sale([line(m, 2)], [{ method: 'cash', amountFils: 32000, tenderedFils: 50000 }]), tokens: [] }));
  assert.equal(r.receiptNo, 1);
  assert.equal(r.totalFils, 32000);
  assert.equal(r.changeFils, 18000);
  assert.equal(r.repName, 'Hosam');
  assert.equal(db.get<{ q: number }>('SELECT qty_on_hand AS q FROM product_variants WHERE id = ?', m)!.q, 8);
  const r2 = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  assert.equal(r2.receiptNo, 2);
  const x = await ok(api.call('shift.report', {}));
  assert.equal(x.salesCount, 2);
  assert.equal(x.salesTotalFils, 48000);
  assert.equal(x.expectedCashFils, 50000 + 32000);
  assert.deepEqual(x.byMethod.map((b) => [b.method, b.salesFils]), [['cash', 32000], ['card', 16000]]);
});

test('payments must match the total; split payments and store credit work', async () => {
  const { api, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const short = await api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 15000 }]), tokens: [] });
  assert.equal(!short.ok && short.error.code, 'invalid_input');
  const split = await ok(api.call('sale.complete', { sale: sale([line(m, 2)], [{ method: 'cash', amountFils: 12000, tenderedFils: 12000 }, { method: 'cliq', amountFils: 20000 }]), tokens: [] }));
  assert.equal(split.payments.length, 2);

  const refund = await ok(api.call('refund.create', { saleId: split.id, items: [{ saleItemId: split.lines[0].id, qty: 1, restock: true }], method: 'credit', reason: 'size', exchange: false }));
  assert.equal(refund.totalFils, 16000);
  assert.match(refund.creditCode!, /^\d{8}$/);
  assert.equal((await ok(api.call('credit.check', { code: refund.creditCode! })))?.balanceFils, 16000);
  await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'credit', amountFils: 16000, creditCode: refund.creditCode! }]), tokens: [] }));
  assert.equal((await ok(api.call('credit.check', { code: refund.creditCode! })))?.balanceFils, 0);
  const again = await api.call('sale.complete', { sale: sale([line(m)], [{ method: 'credit', amountFils: 16000, creditCode: refund.creditCode! }]), tokens: [] });
  assert.equal(!again.ok && again.error.code, 'conflict');
});

test('a sales rep needs approval for discounts, and the approval is recorded on the sale', async () => {
  const { api, db, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const discounted = sale([line(m, 1, 16000, { kind: 'pct', value: 1000 })], [{ method: 'card', amountFils: 14400 }]);
  const direct = await api.call('sale.complete', { sale: discounted, tokens: [] });
  assert.equal(!direct.ok && direct.error.code, 'approval_required');
  const scope = { kind: 'line' as const, variantId: m, quickButtonId: null, qty: 1, unitPriceFils: 16000, discount: { kind: 'pct' as const, value: 1000 } };
  const { token } = await ok(api.call('sale.authorize', { actions: ['sale.discount_line'], approvalCode: 'hosam:1234', detail: '10% off', scope }));
  assert.ok(token);
  const r = await ok(api.call('sale.complete', { sale: discounted, tokens: [token!] }));
  assert.equal(r.totalFils, 14400);
  assert.equal(r.repName, 'Omar');
  const row = db.get<{ approver_id: number; cashier_id: number }>('SELECT approver_id, cashier_id FROM sales WHERE id = ?', r.id)!;
  assert.equal(row.approver_id, db.get<{ id: number }>("SELECT id FROM users WHERE name = 'Hosam'")!.id);
  const reuse = await api.call('sale.complete', { sale: discounted, tokens: [token!] });
  assert.equal(!reuse.ok && reuse.error.code, 'approval_required', 'an approval is used once');
});

test('an approval only covers exactly what was approved', async () => {
  const { api, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const scope = { kind: 'line' as const, variantId: m, quickButtonId: null, qty: 1, unitPriceFils: 16000, discount: { kind: 'pct' as const, value: 500 } };
  const { token } = await ok(api.call('sale.authorize', { actions: ['sale.discount_line'], approvalCode: 'hosam:1234', scope }));
  // Approved 5% on one piece; the cashier tries 15%, then 5% on three pieces.
  for (const l of [line(m, 1, 16000, { kind: 'pct', value: 1500 }), line(m, 3, 16000, { kind: 'pct', value: 500 })]) {
    const total = priceCart([l], null).total;
    const r = await api.call('sale.complete', { sale: sale([l], [{ method: 'card', amountFils: total }]), tokens: [token!] });
    assert.equal(!r.ok && r.error.code, 'approval_required');
  }
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 16000, { kind: 'pct', value: 500 })], [{ method: 'card', amountFils: 15200 }]), tokens: [token!] }));
});

test('discounts that stack past the limit need the over-limit permission', async () => {
  const { api, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  // 15% on the line and 10% on the sale: 23.5% in total, over the 20% limit.
  const s = sale([line(m, 1, 16000, { kind: 'pct', value: 1500 })], [{ method: 'card', amountFils: 12240 }], { cartDiscount: { kind: 'pct', value: 1000 } });
  const r = await api.call('sale.complete', { sale: s, tokens: [] });
  assert.equal(!r.ok && r.error.action, 'sale.discount_over_limit');
  // A price cut counts too: 16 → 12 JD is 25% off.
  const cut = await api.call('sale.complete', { sale: sale([line(m, 1, 12000)], [{ method: 'card', amountFils: 12000 }]), tokens: [], approvalCode: 'lina:7777' });
  assert.equal(!cut.ok && cut.error.code, 'approval_invalid', 'the manager may change prices but not go over the limit');
});

test('discounts above the limit and price changes need their own permission', async () => {
  const { api, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 16000, { kind: 'pct', value: 2000 })], [{ method: 'card', amountFils: 12800 }]), tokens: [] }));
  const over = await api.call('sale.complete', { sale: sale([line(m, 1, 16000, { kind: 'pct', value: 2500 })], [{ method: 'card', amountFils: 12000 }]), tokens: [] });
  assert.equal(!over.ok && over.error.action, 'sale.discount_over_limit');
  const priced = await api.call('sale.complete', { sale: sale([line(m, 1, 15000)], [{ method: 'card', amountFils: 15000 }]), tokens: [] });
  assert.equal(!priced.ok && priced.error.action, 'sale.price_override');
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 15000)], [{ method: 'card', amountFils: 15000 }]), tokens: [], approvalCode: 'hosam:1234' }));
});

test('quick sale buttons sell an amount without an item', async () => {
  const { api, db } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const buttons = await ok(api.call('pos.quickButtons', undefined));
  assert.deepEqual(buttons.map((b) => b.amountFils), [500, 1000, 1500, 2000, 2500, 3000, 5000, 10000]);
  const r = await ok(api.call('sale.complete', { sale: sale([{ variantId: null, quickButtonId: buttons[2].id, qty: 2, unitPriceFils: 1500, discount: null }], [{ method: 'cash', amountFils: 3000 }]), tokens: [] }));
  assert.equal(r.totalFils, 3000);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM stock_movements WHERE reason = ?', 'sale')!.n, 0);
});

test('returns: partial, restock or not, window, and cash limits', async () => {
  const { api, db, m, clock } = await store();
  await ok(api.call('shift.open', { openingCashFils: 1000 }));
  const r = await ok(api.call('sale.complete', { sale: sale([line(m, 3)], [{ method: 'card', amountFils: 48000 }]), tokens: [] }));
  const qty = () => db.get<{ q: number }>('SELECT qty_on_hand AS q FROM product_variants WHERE id = ?', m)!.q;
  assert.equal(qty(), 7);

  const cash = await api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 1, restock: true }], method: 'cash', reason: '', exchange: false });
  assert.equal(!cash.ok && cash.error.code, 'conflict', 'not enough cash in the drawer');
  await ok(api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 1, restock: true }], method: 'card', reason: 'too small', exchange: false }));
  await ok(api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 1, restock: false }], method: 'card', reason: 'torn', exchange: false }));
  assert.equal(qty(), 8, 'only the restocked piece goes back on the shelf');
  const tooMany = await api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 2, restock: true }], method: 'card', reason: '', exchange: false });
  assert.equal(!tooMany.ok && tooMany.error.code, 'invalid_input');

  clock.advance(4 * 86_400_000);
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const late = await api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 1, restock: true }], method: 'card', reason: '', exchange: false });
  assert.equal(!late.ok && late.error.code, 'approval_required');
  await ok(api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 1, restock: true }], method: 'card', reason: '', exchange: false, approvalCode: 'hosam:1234' }));
  const found = await ok(api.call('sale.find', { receiptNo: r.receiptNo }));
  assert.equal(found.lines[0].returnedQty, 3);
  const x = await ok(api.call('shift.report', { approvalCode: 'hosam:1234' }));
  assert.equal(x.refundsTotalFils, 48000);
  assert.equal(x.netFils, 0);
});

test('voiding a sale restores stock and store credit; only in the same shift', async () => {
  const { api, db, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const r = await ok(api.call('sale.complete', { sale: sale([line(m, 2)], [{ method: 'card', amountFils: 32000 }]), tokens: [] }));
  await ok(api.call('sale.void', { saleId: r.id }));
  assert.equal(db.get<{ q: number }>('SELECT qty_on_hand AS q FROM product_variants WHERE id = ?', m)!.q, 10);
  const x = await ok(api.call('shift.report', {}));
  assert.equal(x.salesCount, 0);
  assert.equal(x.voidedCount, 1);
  const twice = await api.call('sale.void', { saleId: r.id });
  assert.equal(!twice.ok && twice.error.code, 'conflict');

  const r2 = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  await ok(api.call('shift.close', { countedCashFils: 0, note: '' }));
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const old = await api.call('sale.void', { saleId: r2.id });
  assert.equal(!old.ok && old.error.code, 'conflict');
});

test('shift cash movements, closing with a difference, and one shift at a time', async () => {
  const { api } = await store();
  await ok(api.call('shift.open', { openingCashFils: 20000 }));
  const second = await api.call('shift.open', { openingCashFils: 0 });
  assert.equal(!second.ok && second.error.code, 'conflict');
  await ok(api.call('shift.cash', { kind: 'pay_in', amountFils: 5000, reason: 'change float' }));
  await ok(api.call('shift.cash', { kind: 'pay_out', amountFils: 3000, reason: 'cleaning' }));
  const tooMuch = await api.call('shift.cash', { kind: 'cash_back', amountFils: 999999, reason: '' });
  assert.equal(!tooMuch.ok && tooMuch.error.code, 'conflict');
  await ok(api.call('shift.cash', { kind: 'no_sale', amountFils: 0, reason: 'change for customer' }));
  const z = await ok(api.call('shift.close', { countedCashFils: 21500, note: 'short 500' }));
  assert.equal(z.expectedCashFils, 22000);
  assert.equal(z.differenceFils, -500);
  assert.equal(z.noSaleCount, 1);
  assert.deepEqual((await ok(api.call('shift.current', undefined))).shift, null);
});

test('reps need approval to close the day and cannot see shift totals without it', async () => {
  const { api } = await store();
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const x = await api.call('shift.report', {});
  assert.equal(!x.ok && x.error.code, 'approval_required');
  const z = await api.call('shift.close', { countedCashFils: 0, note: '' });
  assert.equal(!z.ok && z.error.code, 'approval_required');
  await ok(api.call('shift.close', { countedCashFils: 0, note: '', approvalCode: 'hosam:1234' }));
});

test('held sales, sales rep codes, and privacy view', async () => {
  const { api } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const held = await ok(api.call('held.hold', { label: 'Customer in fitting room', cart: { lines: [{ qty: 2 }, { qty: 1 }] } }));
  assert.equal(held[0].itemCount, 3);
  assert.deepEqual((await ok(api.call('held.resume', { id: held[0].id }))).cart, { lines: [{ qty: 2 }, { qty: 1 }] });
  assert.equal((await ok(api.call('held.list', undefined))).length, 0);

  assert.equal((await ok(api.call('rep.identify', { code: 'omar:5555' }))).name, 'Omar');
  const bad = await api.call('rep.identify', { code: 'omar:0000' });
  assert.equal(!bad.ok && bad.error.code, 'invalid_code');

  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  const p = await api.call('pos.products', {});
  assert.equal(!p.ok && p.error.code, 'denied');
  const shift = await api.call('shift.current', undefined);
  assert.equal(!shift.ok && shift.error.code, 'denied', 'the summary view never sees the till');
});
