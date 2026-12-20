import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, saved, setupStore } from './helpers.ts';
import type { SaleInput } from '../../src/shared/sales.ts';
import { addDays, dayOf, isDay, presetRange, shiftRange, startOfDay } from '../../src/shared/reports.ts';
import { buildXlsx, crc32, toCsv } from '../../src/main/export/xlsx.ts';

// Report days follow the shop's clock (Amman), while the database stores UTC.
process.env.TZ = 'Asia/Amman';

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
  const omar = await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  const m = db.get<{ id: number }>("SELECT id FROM product_variants WHERE barcode = '1000000000009'")!.id;
  const omarId = (Array.isArray(omar) ? omar.find((u: { name: string }) => u.name === 'Omar')!.id : (omar as { id: number }).id) as number;
  return { ...s, m, omarId };
}

const sale = (lines: SaleInput['lines'], payments: SaleInput['payments'], extra: Partial<SaleInput> = {}): SaleInput => ({
  lines, payments, cartDiscount: null, repId: null, customerName: '', customerPhone: '', note: '', ...extra,
});
const line = (variantId: number, qty = 1, unitPriceFils = 16000) => ({ variantId, quickButtonId: null, qty, unitPriceFils, discount: null });
const today = () => dayOf(new Date());

test('periods: presets, stepping and day bounds follow the local calendar', () => {
  const wed = new Date(2026, 11, 9, 15, 0); // Wednesday 9 Dec 2026
  assert.deepEqual(presetRange('today', wed, 6), { from: '2026-12-09', to: '2026-12-09' });
  assert.deepEqual(presetRange('this_week', wed, 6), { from: '2026-12-05', to: '2026-12-11' }, 'weeks start on Saturday');
  assert.deepEqual(presetRange('this_week', wed, 0), { from: '2026-12-06', to: '2026-12-12' });
  assert.deepEqual(presetRange('last_week', wed, 1), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(presetRange('last_month', wed, 6), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(presetRange('this_quarter', wed, 6), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('last_quarter', new Date(2027, 1, 3), 6), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(shiftRange({ from: '2026-01-01', to: '2026-03-31' }, 1), { from: '2026-04-01', to: '2026-06-30' }, 'quarters step by quarter');
  assert.deepEqual(shiftRange({ from: '2026-02-01', to: '2026-02-28' }, -1), { from: '2026-01-01', to: '2026-01-31' });
  assert.deepEqual(shiftRange({ from: '2026-12-05', to: '2026-12-11' }, -1), { from: '2026-11-28', to: '2026-12-04' });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.ok(isDay('2028-02-29') && !isDay('2026-02-29') && !isDay('2026-13-01') && !isDay('x'));
  assert.equal(startOfDay('2026-12-09').toISOString(), '2026-12-08T21:00:00.000Z', 'Amman (UTC+3) midnight is 21:00 UTC the day before');
});

test('sales report: totals, returns, cost, profit, methods, staff, categories and items', async () => {
  const { api, m, omarId } = await store();
  await ok(api.call('shift.open', { openingCashFils: 10000 }));
  const a = await ok(api.call('sale.complete', { sale: sale([line(m, 2)], [{ method: 'cash', amountFils: 32000, tenderedFils: 32000 }], { repId: omarId }), tokens: [] }));
  await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  const qb = (await ok(api.call('qb.list', undefined)))[0];
  await ok(api.call('sale.complete', { sale: sale([{ variantId: null, quickButtonId: qb.id, qty: 1, unitPriceFils: qb.amountFils, discount: null }], [{ method: 'cash', amountFils: qb.amountFils, tenderedFils: qb.amountFils }]), tokens: [] }));
  await ok(api.call('refund.create', { saleId: a.id, items: [{ saleItemId: a.lines[0].id, qty: 1, restock: true }], method: 'cash', reason: '', exchange: false }));
  const voided = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  await ok(api.call('sale.void', { saleId: voided.id }));

  const r = await ok(api.call('report.sales', { range: { from: today(), to: today() } }));
  const s = r.summary;
  assert.equal(s.salesCount, 3);
  assert.equal(s.salesFils, 48000 + qb.amountFils);
  assert.equal(s.refundsFils, 16000);
  assert.equal(s.netFils, 32000 + qb.amountFils);
  assert.equal(s.voidedCount, 1);
  assert.equal(s.costFils, 3 * 7000 - 7000, 'returned items give their cost back');
  assert.equal(s.grossProfitFils, s.netFils - 14000);
  assert.equal(s.quickSalesFils, qb.amountFils);
  assert.equal(s.expensesFils, 0);
  assert.deepEqual(r.byMethod.map((x) => [x.method, x.salesFils, x.refundsFils]), [['cash', 32000 + qb.amountFils, 16000], ['card', 16000, 0]]);
  const omar = r.byRep!.find((x) => x.name === 'Omar')!;
  assert.equal(omar.netFils, 16000, 'a return counts against the rep who made the sale');
  const shirts = r.byCategory.find((c) => c.nameEn === 'Shirts')!;
  assert.equal(shirts.qty, 2);
  assert.equal(shirts.netFils, 32000);
  assert.equal(shirts.profitFils, 32000 - 14000);
  assert.equal(r.topItems[0].nameEn, 'Oxford shirt');
  assert.equal(r.topItems[0].qty, 2);
  assert.equal(r.series.length, 1);
  assert.equal(r.series[0].netFils, s.netFils);
  assert.equal(r.hours.reduce((t, h) => t + h.salesCount, 0), 3);
});

test('a sale just after midnight belongs to that local day', async () => {
  const { api, db, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const x = await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  const early = new Date(startOfDay(today()).getTime() + 30 * 60_000).toISOString(); // 00:30 Amman = 21:30 UTC yesterday
  db.run('UPDATE sales SET created_at = ? WHERE id = ?', early, x.id);
  const t = await ok(api.call('report.sales', { range: { from: today(), to: today() } }));
  assert.equal(t.summary.salesCount, 1);
  assert.equal(t.hours[0].salesCount, 1);
  const y = await ok(api.call('report.sales', { range: { from: addDays(today(), -1), to: addDays(today(), -1) } }));
  assert.equal(y.summary.salesCount, 0);
  const month = await ok(api.call('report.sales', { range: { from: addDays(today(), -100), to: today() } }));
  assert.equal(month.granularity, 'month');
  assert.equal(month.series.at(-1)!.key, today().slice(0, 7));
  assert.equal(month.series.at(-1)!.salesCount, 1);
});

test('report ranges are checked', async () => {
  const { api } = await store();
  for (const range of [{ from: '2026-12-09', to: '2026-12-01' }, { from: 'nope', to: '2026-12-01' }, { from: '2020-01-01', to: '2026-12-01' }]) {
    const r = await api.call('report.sales', { range });
    assert.equal(!r.ok && r.error.code, 'invalid_input');
  }
});

test('report access: reps need approval, profit and staff follow permissions, privacy view is scaled', async () => {
  const { api, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('sale.complete', { sale: sale([line(m, 2)], [{ method: 'card', amountFils: 32000 }]), tokens: [] }));
  const range = { from: today(), to: today() };
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));

  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('report.sales', { range });
  assert.equal(!rep.ok && rep.error.code, 'approval_required');
  const approved = await ok(api.call('report.sales', { range, approvalCode: 'hosam:1234' }));
  assert.equal(approved.summary.grossProfitFils, null, 'reps don’t see profit');
  assert.equal(approved.byRep, null);
  const exp = await api.call('report.export', { kind: 'sales', format: 'csv', range, language: 'en' });
  assert.equal(!exp.ok && exp.error.code, 'denied');

  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const mgr = await ok(api.call('report.sales', { range }));
  assert.equal(mgr.summary.grossProfitFils, null, 'managers need the profit permission');
  assert.ok(mgr.byRep);

  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  const full = await api.call('report.sales', { range });
  assert.equal(!full.ok && full.error.code, 'denied', 'the summary view has no item reports');
  const p = await ok(api.call('summary.view', { range }));
  assert.equal(p.netFils, Math.round(32000 * 0.3));
  assert.equal(p.salesFils, Math.round(32000 * 0.3));
  assert.ok(!('salesCount' in p) && !('byCategory' in p) && !('topItems' in p), 'no counts or items');
  const pe = await api.call('report.export', { kind: 'sales', format: 'pdf', range, language: 'en', approvalCode: 'hosam:1234' });
  assert.equal(!pe.ok && pe.error.code, 'denied', 'nothing leaves the till in the summary view');
});

test('expenses: add, pay from the till, edit, delete; reports subtract them', async () => {
  const { api, db, m } = await store();
  const cats = await ok(api.call('expense.categories', undefined));
  const rent = cats.find((c) => c.nameEn === 'Rent')!;
  const bags = cats.find((c) => c.icon === 'bag')!;
  const day = today();

  const noShift = await api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 2500, paidOn: day, method: 'till', payee: '', note: '' } });
  assert.equal(!noShift.ok && noShift.error.code, 'conflict', 'paying from the till needs an open shift');

  await ok(api.call('shift.open', { openingCashFils: 20000 }));
  await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  const e1 = await ok(api.call('expense.save', { expense: { categoryId: rent.id, amountFils: 300000, paidOn: day, method: 'bank', payee: 'Landlord', note: 'December' } }));
  const e2 = await ok(api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 2500, paidOn: day, method: 'till', payee: 'Bag shop', note: '' } }));
  assert.ok(e2.shiftId);
  const x = await ok(api.call('shift.report', {}));
  assert.equal(x.payOutFils, 2500);
  assert.equal(x.expectedCashFils, 17500, 'cash paid from the till leaves the drawer count');

  const tooMuch = await api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 999999, paidOn: day, method: 'till', payee: '', note: '' } });
  assert.equal(!tooMuch.ok && tooMuch.error.code, 'conflict', 'can’t pay more than the drawer holds');
  const future = await api.call('expense.save', { expense: { categoryId: rent.id, amountFils: 1, paidOn: addDays(day, 1), method: 'cash', payee: '', note: '' } });
  assert.equal(!future.ok && future.error.code, 'invalid_input');

  const changeTill = await api.call('expense.save', { expense: { id: e2.id, categoryId: bags.id, amountFils: 3000, paidOn: day, method: 'till', payee: '', note: '' } });
  assert.equal(!changeTill.ok && changeTill.error.code, 'conflict');
  const renamed = await ok(api.call('expense.save', { expense: { id: e2.id, categoryId: bags.id, amountFils: 2500, paidOn: day, method: 'till', payee: 'Bag shop', note: 'Large bags' } }));
  assert.equal(renamed.note, 'Large bags');
  await ok(api.call('expense.save', { expense: { ...e1, amountFils: 250000 } }));

  let list = await ok(api.call('expense.list', { from: day, to: day }));
  assert.equal(list.totalFils, 252500);
  const r = await ok(api.call('report.sales', { range: { from: day, to: day } }));
  assert.equal(r.summary.expensesFils, 252500);
  assert.equal(r.summary.netProfitFils, 16000 - 7000 - 252500);
  assert.deepEqual(r.expenses!.map((e) => e.amountFils), [250000, 2500]);

  await ok(api.call('expense.delete', { id: e1.id, reason: 'typo' }));
  list = await ok(api.call('expense.list', { from: day, to: day }));
  assert.equal(list.rows.length, 1);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action_key LIKE 'expense.%'")!.n, 5);

  // Reps may add an expense only with approval; it records who approved.
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const repTry = await api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 500, paidOn: day, method: 'cash', payee: '', note: '' } });
  assert.equal(!repTry.ok && repTry.error.code, 'approval_required');
  const repOk = await ok(api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 500, paidOn: day, method: 'cash', payee: '', note: '' }, approvalCode: 'hosam:1234' }));
  assert.ok(db.get<{ approver_id: number }>('SELECT approver_id FROM expenses WHERE id = ?', repOk.id)!.approver_id);
  const repDel = await api.call('expense.delete', { id: repOk.id, reason: '' });
  assert.equal(!repDel.ok && repDel.error.code, 'denied');
});

test('expense types can be added, renamed and hidden', async () => {
  const { api } = await store();
  let cats = await ok(api.call('expense.saveCategory', { nameEn: 'Cleaning', nameAr: 'تنظيف', icon: 'tools' }));
  const c = cats.find((x) => x.nameEn === 'Cleaning')!;
  cats = await ok(api.call('expense.saveCategory', { id: c.id, nameEn: 'Cleaning', nameAr: 'تنظيف', icon: 'nonsense', active: false }));
  const hidden = cats.find((x) => x.id === c.id)!;
  assert.equal(hidden.active, false);
  assert.equal(hidden.icon, 'other', 'unknown icons fall back');
  const use = await api.call('expense.save', { expense: { categoryId: c.id, amountFils: 100, paidOn: today(), method: 'cash', payee: '', note: '' } });
  assert.equal(!use.ok && use.error.code, 'invalid_input', 'hidden types can’t take new expenses');
});

test('stock value counts what is on hand at cost and at selling price', async () => {
  const { api } = await store();
  const r = await ok(api.call('report.stock', {}));
  assert.equal(r.totals.units, 11);
  assert.equal(r.totals.costFils, 11 * 7000);
  assert.equal(r.totals.retailFils, 11 * 16000);
  assert.equal(r.rows[0].nameEn, 'Shirts');
});

test('exports: PDF page, Excel workbook and CSV, each logged', async () => {
  const { api, db, m } = await store();
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('sale.complete', { sale: sale([line(m)], [{ method: 'card', amountFils: 16000 }]), tokens: [] }));
  const range = { from: today(), to: today() };
  saved.length = 0;

  const pdf = await ok(api.call('report.export', { kind: 'sales', format: 'pdf', range, language: 'ar' }));
  assert.equal(pdf.path, `/tmp/sales-${today()}.pdf`);
  const html = String(saved[0].data);
  assert.match(html, /dir="rtl"/);
  assert.match(html, /حسام للأزياء/);
  assert.match(html, /صافي المبيعات/);

  await ok(api.call('report.export', { kind: 'sales', format: 'xlsx', range, language: 'en' }));
  const zip = saved[1].data as Uint8Array;
  const entries = readZip(zip);
  assert.ok(entries.has('xl/workbook.xml') && entries.has('[Content_Types].xml'));
  assert.match(entries.get('xl/workbook.xml')!, /sheet name="Summary"/);
  assert.match(entries.get('xl/worksheets/sheet1.xml')!, /Net sales/);
  assert.match(entries.get('xl/worksheets/sheet1.xml')!, /<v>16<\/v>/, 'money is a number in dinars');

  await ok(api.call('report.export', { kind: 'stock', format: 'csv', language: 'en' }));
  const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(saved[2].data as Uint8Array);
  assert.ok(csv.startsWith('﻿'));
  assert.match(csv, /Shirts,1,10,70,160/);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action_key = 'report.export'")!.n, 3);
});

test('xlsx and csv writers', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const x = buildXlsx([{ name: 'A/B:C', rows: [['<&>', 1.5, { v: 2, fmt: 'money' }, null]] }, { name: 'a/b:c', rows: [] }]);
  const e = readZip(x);
  assert.match(e.get('xl/workbook.xml')!, /name="A B C".*name="a b c 2"/, 'sheet names are cleaned and kept unique');
  assert.match(e.get('xl/worksheets/sheet1.xml')!, /&lt;&amp;&gt;/);
  assert.equal(toCsv([['=SUM(A1)', 'a,b', -3]]), '﻿\'=SUM(A1),"a,b",-3\r\n', 'formulas are disarmed; negative numbers stay numbers');
});

/** Reads a stored (uncompressed) zip into name → text. */
function readZip(zip: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const extra = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(zip.subarray(p + 30, p + 30 + nameLen));
    const start = p + 30 + nameLen + extra;
    const data = zip.subarray(start, start + size);
    assert.equal(crc32(data), dv.getUint32(p + 14, true), `crc of ${name}`);
    out.set(name, new TextDecoder().decode(data));
    p = start + size;
  }
  assert.equal(dv.getUint32(p, true), 0x02014b50, 'central directory follows the entries');
  return out;
}

test('profit leaves out the tax included in prices', async () => {
  const { api, m } = await store();
  const settings = (await ok(api.call('app.status', undefined))).settings;
  await ok(api.call('settings.update', { key: 'sales', value: { ...settings.sales, taxRateBp: 1600 } }));
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const x = await ok(api.call('sale.complete', { sale: sale([line(m, 1, 11600)], [{ method: 'card', amountFils: 11600 }]), tokens: [] }));
  assert.equal(x.taxFils, 1600);
  const r = await ok(api.call('report.sales', { range: { from: today(), to: today() } }));
  assert.equal(r.summary.taxFils, 1600);
  assert.equal(r.summary.grossProfitFils, 10000 - 7000, 'the 1.600 of tax isn’t profit');
  assert.equal(r.summary.marginBp, 3000);
  assert.equal(r.series[0].profitFils, 3000);
  assert.equal(r.byCategory[0].profitFils, 3000);
  assert.equal(r.topItems[0].profitFils, 3000);
});

test('deleting a till expense puts the cash back while its shift is open', async () => {
  const { api } = await store();
  const bags = (await ok(api.call('expense.categories', undefined))).find((c) => c.icon === 'bag')!;
  await ok(api.call('shift.open', { openingCashFils: 100000 }));
  const typo = await ok(api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 50000, paidOn: today(), method: 'till', payee: '', note: '' } }));
  await ok(api.call('expense.delete', { id: typo.id, reason: 'typo' }));
  await ok(api.call('expense.save', { expense: { categoryId: bags.id, amountFils: 5000, paidOn: today(), method: 'till', payee: '', note: '' } }));
  assert.equal((await ok(api.call('shift.report', {}))).expectedCashFils, 95000);

  // Once the shift is closed its count is final: deleting no longer touches the drawer.
  await ok(api.call('shift.close', { countedCashFils: 95000, note: '' }));
  const last = (await ok(api.call('expense.list', { from: today(), to: today() }))).rows[0];
  const edit = await api.call('expense.save', { expense: { ...last, amountFils: 4000 } });
  assert.equal(!edit.ok && edit.error.code, 'conflict');
  await ok(api.call('expense.delete', { id: last.id, reason: '' }));
  await ok(api.call('shift.open', { openingCashFils: 95000 }));
  assert.equal((await ok(api.call('shift.report', {}))).expectedCashFils, 95000);
});

test('the expense list is only for people fully allowed; the summary view gets reduced totals without payroll', async () => {
  const { api } = await store();
  const rent = (await ok(api.call('expense.categories', undefined))).find((c) => c.icon === 'rent')!;
  await ok(api.call('expense.save', { expense: { categoryId: rent.id, amountFils: 900000, paidOn: today(), method: 'bank', payee: 'Landlord', note: '' } }));
  const salaries = (await ok(api.call('expense.categories', undefined))).find((c) => c.icon === 'salary')!;
  await ok(api.call('expense.save', { expense: { categoryId: salaries.id, amountFils: 300000, paidOn: today(), method: 'bank', payee: 'Omar', note: 'entered before Payroll' } }));
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));

  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('expense.list', { from: today(), to: today() });
  assert.equal(!rep.ok && rep.error.code, 'denied', 'reps can add expenses with approval but not read salaries and rent');
  assert.ok((await ok(api.call('expense.categories', undefined))).length > 0, 'they still get the types to choose from');

  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const people = await ok(api.call('payroll.people', undefined));
  await ok(api.call('payroll.add', { entry: { userId: people.find((x) => x.name === 'Omar')!.id, period: today().slice(0, 7), amountFils: 400000, method: 'bank', paidOn: today(), note: '' } }));

  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  const list = await api.call('expense.list', { from: today(), to: today() });
  assert.equal(!list.ok && list.error.code, 'denied');
  const p = await ok(api.call('summary.view', { range: { from: today(), to: today() } }));
  assert.equal(p.expensesFils, 270000, 'rent at 30%, and no payroll at all');
  assert.deepEqual(p.expenses.map((e) => e.nameEn), ['Rent']);
});

