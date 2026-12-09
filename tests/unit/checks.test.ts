import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatform, ok, saved, setupStore } from './helpers.ts';
import { Api } from '../../src/main/api.ts';
import type { SaleInput } from '../../src/shared/sales.ts';
import { dayOf } from '../../src/shared/reports.ts';

process.env.TZ = 'Asia/Amman';

async function store() {
  const s = await setupStore();
  const { api, db } = s;
  await ok(api.call('auth.login', { code: '1234' }));
  const cats = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'Shirts', nameAr: 'قمصان', iconKey: 'shirt', color: '#23408E', sortOrder: 0 }));
  await ok(api.call('inv.saveProduct', { id: null, product: { categoryId: cats[0].id, nameEn: 'Oxford shirt', nameAr: 'قميص', type: '', brand: '', supplierId: null, notes: '',
    variants: [{ id: null, size: 'M', color: 'Blue', barcode: '1000000000009', costFils: 7000, priceFils: 16000, reorderLevel: 0, openingQty: 20 }] } }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  const m = db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '1000000000009'")!.id;
  return { ...s, m };
}

const sale = (lines: SaleInput['lines'], payments: SaleInput['payments'], extra: Partial<SaleInput> = {}): SaleInput => ({
  lines, payments, cartDiscount: null, repId: null, customerName: '', customerPhone: '', note: '', ...extra,
});
const line = (variantId: number, qty = 1, unitPriceFils = 16000, discount: SaleInput['lines'][number]['discount'] = null) => ({ variantId, quickButtonId: null, qty, unitPriceFils, discount });
const today = () => dayOf(new Date());
const range = () => ({ from: today(), to: today() });
const kinds = (r: { flags: { kind: string }[] }) => r.flags.map((f) => f.kind).sort();

test('checks find cash differences, cancelled sales, discounts, price cuts, reprints, late returns and drawer opens', async () => {
  const { api, db, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 20000 }));
  const a = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'cash', amountFils: 16000, tenderedFils: 16000 }]), tokens: [] }));
  const printed = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  db.run('UPDATE sales SET print_count = 1 WHERE id = ?', printed.id);
  await ok(api.call('sale.void', { saleId: printed.id }));
  const plain = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  await ok(api.call('sale.void', { saleId: plain.id }));
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 16000, { kind: 'pct', value: 5000 })], [{ method: 'card', amountFils: 8000 }]), tokens: [] }));
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 12000)], [{ method: 'card', amountFils: 12000 }]), tokens: [] }));
  const old = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  db.run('UPDATE sales SET created_at = ? WHERE id = ?', new Date(Date.now() - 10 * 86_400_000).toISOString(), old.id);
  // Printed today for a sale ten days old (its first print was long ago): flagged today, as a reprint.
  db.run('UPDATE sales SET print_count = 1 WHERE id = ?', old.id);
  await ok(api.call('print.salePdf', { saleId: old.id }));
  await ok(api.call('refund.create', { saleId: old.id, items: [{ saleItemId: old.lines[0].id, qty: 1, restock: false }], method: 'card', reason: '', exchange: false }));
  await ok(api.call('shift.cash', { kind: 'no_sale', amountFils: 0, reason: 'change for a customer' }));
  // 36.000 expected in the drawer; 30.000 counted.
  await ok(api.call('shift.close', { countedCashFils: 30000, note: '' }));

  const r = await ok(api.call('checks.report', { range: range() }));
  // The price typed 25% lower also counts toward the discount limit, as at the till.
  assert.deepEqual(kinds(r), ['cash_short', 'discount_over_limit', 'discount_over_limit', 'no_sale', 'not_restocked', 'price_cut', 'refund_late', 'reprint', 'void', 'void_after_print'].sort());
  const reprint = r.flags.find((f) => f.kind === 'reprint')!;
  assert.equal(reprint.detail.days, 10);
  assert.equal(reprint.detail.pdf, 1);
  const short = r.flags.find((f) => f.kind === 'cash_short')!;
  assert.equal(short.amountFils, -6000);
  assert.equal(short.severity, 'high');
  assert.equal(r.flags[0].severity, 'high', 'important things come first');
  assert.deepEqual(r.flags.filter((f) => f.kind === 'discount_over_limit').map((f) => f.detail.pct).sort(), [25, 50]);
  assert.equal(r.flags.find((f) => f.kind === 'price_cut')!.amountFils, -4000);
  assert.equal(r.flags.find((f) => f.kind === 'refund_late')!.detail.days, 10);
  assert.equal(r.flags.find((f) => f.kind === 'not_restocked')!.amountFils, -7000);
  assert.equal(r.summary.cashDifferenceFils, -6000);
  assert.equal(r.summary.shiftsOff, 1);
  assert.equal(r.summary.stockLossFils, 7000);
  assert.equal(r.shifts[0].expectedFils, 36000);
  const hosam = r.staff.find((x) => x.name === 'Hosam')!;
  assert.equal(hosam.voids, 2);
  assert.equal(hosam.noSales, 1);
  assert.equal(hosam.cashDifferenceFils, -6000);
  void a;
});

test('small cash differences within the allowed amount are not flagged', async () => {
  const { api } = await store();
  await ok(api.call('shift.open', { openingCashFils: 20000 }));
  await ok(api.call('shift.close', { countedCashFils: 19500, note: '' }));
  const r = await ok(api.call('checks.report', { range: range() }));
  assert.equal(r.flags.length, 0);
  assert.equal(r.summary.cashDifferenceFils, -500);
  const status = await ok(api.call('app.status', undefined));
  await ok(api.call('settings.update', { key: 'sales', value: { ...status.settings.sales, cashToleranceFils: 0 } }));
  assert.equal((await ok(api.call('checks.report', { range: range() }))).flags[0].kind, 'cash_short');
});

test('stock: count shortages and write-offs are flagged and valued at cost', async () => {
  const { api, m } = await store();
  await ok(api.call('inv.adjust', { variantId: m, reason: 'damaged', qty: 2, note: 'torn' }));
  const { id } = await ok(api.call('count.start', { scope: 'full', categoryId: null, note: '' }));
  await ok(api.call('count.set', { id, variantId: m, qty: 15 }));
  await ok(api.call('count.apply', { id, uncountedAsZero: false }));
  const r = await ok(api.call('checks.report', { range: range() }));
  const off = r.flags.find((f) => f.kind === 'write_off')!;
  assert.equal(off.amountFils, -14000);
  assert.equal(off.detail.reason, 'damaged');
  const count = r.flags.find((f) => f.kind === 'count_loss')!;
  assert.equal(count.detail.missing, 3);
  assert.equal(count.amountFils, -21000);
  assert.equal(r.counts[0].missingFils, 21000);
  assert.equal(r.summary.stockLossFils, 35000);
});

test('alarms: wrong codes and the duress code are flagged, but never inside a duress session', async () => {
  const { api, db } = await store();
  await ok(api.call('special.save', { kind: 'duress', code: '9111', enabled: true }));
  await ok(api.call('auth.logout', undefined));
  for (let i = 0; i < 6; i++) await api.call('auth.login', { code: '0000' });
  // The till is now locked for a while; a fresh start of the app (same database) can sign in again.
  const api2 = new Api(db, fakePlatform);
  await ok(api2.call('auth.login', { code: '9111' }));
  const underDuress = await ok(api2.call('checks.report', { range: range() }));
  assert.ok(!underDuress.flags.some((f) => f.kind === 'duress' || f.kind === 'failed_codes'), 'nothing hints at the alarm');
  for (const kind of ['duress', ['duress']]) {
    const alarm = await api2.call('checks.review', { kind: kind as string, refId: 1, note: '', range: range() });
    assert.ok(!alarm.ok, 'the alarm can’t be marked as seen from a duress session');
  }

  await ok(api2.call('auth.login', { code: '1234' }));
  const owner = await ok(api2.call('checks.report', { range: range() }));
  assert.ok(owner.flags.some((f) => f.kind === 'duress'));
  assert.ok(owner.flags.some((f) => f.kind === 'failed_codes'));
});

test('marking as checked, permissions and export', async () => {
  const { api } = await store();
  await ok(api.call('shift.open', { openingCashFils: 20000 }));
  await ok(api.call('shift.close', { countedCashFils: 10000, note: '' }));
  let r = await ok(api.call('checks.report', { range: range() }));
  const f = r.flags[0];
  const ahead = await api.call('checks.review', { kind: 'cash_short', refId: f.refId + 1, note: '', range: range() });
  assert.equal(!ahead.ok && ahead.error.code, 'not_found', 'nothing can be marked before it happens');
  await ok(api.call('checks.review', { kind: f.kind, refId: f.refId, note: 'Paid the supplier from the drawer', range: range() }));
  const again = await api.call('checks.review', { kind: f.kind, refId: f.refId, note: '', range: range() });
  assert.equal(!again.ok && again.error.code, 'conflict');
  r = await ok(api.call('checks.report', { range: range() }));
  assert.equal(r.summary.toReview, 0);
  assert.equal(r.flags[0].review!.by, 'Hosam');
  assert.equal(r.flags[0].review!.note, 'Paid the supplier from the drawer');

  saved.length = 0;
  await ok(api.call('report.export', { kind: 'checks', format: 'pdf', range: range(), language: 'en' }));
  assert.match(String(saved[0].data), /Cash short/);
  assert.match(String(saved[0].data), /Paid the supplier/);

  await ok(api.call('special.save', { kind: 'privacy', code: '2468', enabled: true, config: { displayPct: 30 } }));
  await ok(api.call('auth.login', { code: '2468' }));
  const priv = await api.call('checks.report', { range: range() });
  assert.equal(!priv.ok && priv.error.code, 'denied', 'the privacy view can’t see real cash counts');
  await ok(api.call('auth.login', { code: '7777' }));
  assert.ok((await ok(api.call('checks.report', { range: range() }))).flags.length, 'managers see checks');
  await ok(api.call('auth.login', { code: '5555' }));
  const rep = await api.call('checks.report', { range: range() });
  assert.equal(!rep.ok && rep.error.code, 'denied', 'sales reps don’t');
});

test('discount checks follow the till’s rule, line by line', async () => {
  const { api, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  // One line at 50% among four at full price: over the limit even though the sale overall is 10% off.
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 16000, { kind: 'pct', value: 5000 }), line(m, 4)], [{ method: 'card', amountFils: 72000 }]), tokens: [] }));
  // Exactly at the 20% limit: not flagged.
  await ok(api.call('sale.complete', { sale: sale([line(m, 1, 16000, { kind: 'pct', value: 2000 })], [{ method: 'card', amountFils: 12800 }]), tokens: [] }));
  const r = await ok(api.call('checks.report', { range: range() }));
  const d = r.flags.filter((f) => f.kind === 'discount_over_limit');
  assert.equal(d.length, 1);
  assert.equal(d[0].detail.pct, 50);
  assert.equal(d[0].amountFils, -8000);
});

test('a reviewed cancellation stays reviewed if its receipt is printed later; losses aren’t offset by gains', async () => {
  const { api, db, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const x = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  await ok(api.call('sale.void', { saleId: x.id }));
  await ok(api.call('checks.review', { kind: 'void', refId: x.id, note: 'Customer changed mind', range: range() }));
  db.run('UPDATE sales SET print_count = print_count + 1 WHERE id = ?', x.id);
  const r = await ok(api.call('checks.report', { range: range() }));
  const v = r.flags.find((f) => f.refId === x.id)!;
  assert.equal(v.kind, 'void_after_print');
  assert.ok(v.review, 'still reviewed');

  await ok(api.call('inv.adjust', { variantId: m, reason: 'lost', qty: 1, note: '' }));
  await ok(api.call('inv.adjust', { variantId: m, reason: 'adjust', newQty: 30, note: 'found a box' }));
  const after = await ok(api.call('checks.report', { range: range() }));
  assert.equal(after.summary.stockLossFils, 7000, 'the box found doesn’t cancel the piece lost');
});
