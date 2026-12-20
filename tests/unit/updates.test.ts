// December updates: name-only items, owner-only stock room, outside storage, payroll,
// the cash drawer on every sale, typed paper widths and usernames for existing staff.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { drawerPulses, ok, printed, setupStore } from './helpers.ts';
import { wrapDb, type RawDatabase } from '../../src/main/db/db.ts';
import { MIGRATIONS, migrate } from '../../src/main/db/migrations.ts';
import { isValidEan13 } from '../../src/main/services/barcodes.ts';
import { dotsForPaper, printableWidthMm } from '../../src/shared/receipt.ts';
import type { SaleInput } from '../../src/shared/sales.ts';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const sale = (lines: SaleInput['lines'], payments: SaleInput['payments']): SaleInput => ({
  lines, payments, cartDiscount: null, repId: null, customerName: '', customerPhone: '', note: '',
});

async function shop() {
  const s = await setupStore();
  const { api } = s;
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  return s;
}

test('a category or item needs only its name; new items get a barcode', async () => {
  const { api, db } = await shop();
  const cats = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: '', nameAr: 'جاكيتات', iconKey: '', color: '', sortOrder: 0 } as never));
  const cat = cats.find((c) => c.nameAr === 'جاكيتات')!;
  assert.equal(cat.nameEn, 'جاكيتات');
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: { categoryId: cat.id, nameEn: 'Denim jacket', variants: [] } as never }));
  const { product } = await ok(api.call('inv.product', { id }));
  assert.equal(product.variants.length, 1, 'one plain size');
  assert.ok(isValidEan13(product.variants[0].barcode) && product.variants[0].barcode.startsWith('200'), 'an in-store barcode is set');
  assert.equal(product.variants[0].priceFils, 0);
  // No category at all: it goes to "General".
  const { id: id2 } = await ok(api.call('inv.saveProduct', { id: null, product: { nameEn: 'Gift wrap' } as never }));
  const general = db.get<{ name_en: string }>('SELECT c.name_en FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ?', id2);
  assert.equal(general?.name_en, 'General');
  const none = await api.call('inv.saveProduct', { id: null, product: { nameEn: ' ' } as never });
  assert.equal(!none.ok && none.error.code, 'invalid_input', 'the name is still needed');
});

test('an item saved without a price is sold at a typed price without approval', async () => {
  const { api } = await shop();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: { nameEn: 'Sample', variants: [] } as never }));
  const v = (await ok(api.call('inv.product', { id }))).product.variants[0];
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const r = await ok(api.call('sale.complete', { sale: sale([{ variantId: v.id, quickButtonId: null, qty: 1, unitPriceFils: 7500, discount: null }], [{ method: 'cash', amountFils: 7500 }]), tokens: [] }));
  assert.equal(r.totalFils, 7500);
});

test('the stock room is the owner’s by default; the till still finds items', async () => {
  const { api } = await shop();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: { nameEn: 'Tee', variants: [{ id: null, size: 'M', color: '', barcode: '', costFils: 3000, priceFils: 9000, reorderLevel: 0, openingQty: 4 }] } as never }));
  const code = (await ok(api.call('inv.product', { id }))).product.variants[0].barcode;
  for (const who of [{ username: 'lina', code: '7777' }, { username: 'omar', code: '5555' }]) {
    await ok(api.call('auth.login', who));
    for (const [method, args] of [['inv.product', { id }], ['inv.movements', { variantId: 1 }], ['storage.add', { lines: [{ variantId: 1, qty: 1 }] }]] as const) {
      const r = await api.call(method as 'inv.product', args as never);
      assert.equal(!r.ok && r.error.code, 'denied', `${who.username}: ${method}`);
    }
    const save = await api.call('inv.saveProduct', { id: null, product: { nameEn: 'X' } as never, approvalCode: 'hosam:1234' });
    assert.equal(!save.ok && save.error.code, 'denied', 'not even with the owner’s approval');
    assert.ok(await ok(api.call('inv.findBarcode', { barcode: code })), 'scanning at the till still works');
    assert.equal((await ok(api.call('pos.products', {}))).length, 1);
  }
  // A manager who may print labels can browse items to print them.
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  assert.equal((await ok(api.call('inv.stock', {}))).total, 1);
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('inv.stock', {});
  assert.ok(!rep.ok);
});

test('outside storage: add, bring into the shop, history, value; the till sells shop stock only', async () => {
  const { api, db } = await shop();
  const { id } = await ok(api.call('inv.saveProduct', {
    id: null,
    product: { nameEn: 'Coat', variants: [{ id: null, size: 'L', color: '', barcode: '', costFils: 20000, priceFils: 50000, reorderLevel: 0, openingQty: 1, openingOutside: 10 }] } as never,
  }));
  const vid = (await ok(api.call('inv.product', { id }))).product.variants[0].id;
  const row = () => db.get<{ qty_on_hand: number; qty_outside: number; cost_fils: number }>('SELECT qty_on_hand, qty_outside, cost_fils FROM product_variants WHERE id = ?', vid)!;
  assert.deepEqual([row().qty_on_hand, row().qty_outside], [1, 10]);
  // History is ordered by time; real moves are seconds apart, here a few milliseconds.
  const pause = () => new Promise((r) => setTimeout(r, 5));
  await pause();
  await ok(api.call('storage.add', { lines: [{ variantId: vid, qty: 11, unitCostFils: 31000 }] }));
  await pause();
  assert.equal(row().qty_outside, 21);
  assert.equal(row().cost_fils, Math.round((11 * 20000 + 11 * 31000) / 22), 'one average cost across shop and storage');

  const tooMany = await api.call('storage.bringIn', { lines: [{ variantId: vid, qty: 22 }] });
  assert.equal(!tooMany.ok && tooMany.error.code, 'invalid_input');
  await ok(api.call('storage.bringIn', { lines: [{ variantId: vid, qty: 6 }], note: 'Saturday' }));
  await pause();
  assert.deepEqual([row().qty_on_hand, row().qty_outside], [7, 15]);
  await ok(api.call('storage.setQty', { variantId: vid, qty: 14, note: 'counted' }));

  const stock = await ok(api.call('inv.stock', { outside: true }));
  assert.equal(stock.rows[0].qtyOutside, 14);
  const moves = await ok(api.call('inv.movements', { variantId: vid }));
  assert.deepEqual(
    moves.slice(0, 4).map((m) => [m.location, m.reason, m.qtyChange]),
    [['outside', 'storage_adjust', -1], ['store', 'receive', 6], ['outside', 'storage_bring_in', -6], ['outside', 'storage_add', 11]],
  );
  const value = await ok(api.call('report.stock', {}));
  assert.equal(value.totals.units, 7);
  assert.equal(value.totals.outsideUnits, 14);
  assert.equal(value.totals.outsideRetailFils, 14 * 50000);

  await ok(api.call('shift.open', { openingCashFils: 0 }));
  await ok(api.call('sale.complete', { sale: sale([{ variantId: vid, quickButtonId: null, qty: 2, unitPriceFils: 50000, discount: null }], [{ method: 'card', amountFils: 100000 }]), tokens: [] }));
  assert.deepEqual([row().qty_on_hand, row().qty_outside], [5, 14], 'a sale never touches the storage');
});

test('payroll: owner only, counted in expenses and profit, details hidden from everyone else', async () => {
  const { api, db } = await shop();
  const people = await ok(api.call('payroll.people', undefined));
  assert.deepEqual(people.map((p) => p.name).sort(), ['Hosam', 'Lina', 'Omar']);
  const omar = people.find((p) => p.name === 'Omar')!;
  const month = today().slice(0, 7);
  const entry = await ok(api.call('payroll.add', { entry: { userId: omar.id, period: month, amountFils: 350000, method: 'bank', paidOn: today(), note: 'December' } }));
  assert.equal(entry.name, 'Omar');
  assert.equal((await ok(api.call('payroll.list', { period: month }))).length, 1);

  const report = await ok(api.call('report.sales', { range: { from: today(), to: today() } }));
  assert.equal(report.summary.expensesFils, 350000, 'payroll counts as an expense');
  assert.equal(report.summary.netProfitFils, -350000);
  const list = await ok(api.call('expense.list', { from: today(), to: today() }));
  assert.equal(list.rows.length, 0, 'the expense list leaves payroll lines out');
  const cats = await ok(api.call('expense.categories', undefined));
  assert.ok(!cats.some((c) => c.nameEn === 'Payroll'), 'payroll can’t be entered as an ordinary expense');
  const pc = db.get<{ id: number }>("SELECT id FROM expense_categories WHERE kind = 'payroll'")!.id;
  const sneak = await api.call('expense.save', { expense: { categoryId: pc, amountFils: 1, paidOn: today(), method: 'bank', payee: 'x', note: '' } });
  assert.ok(!sneak.ok);
  const audits = JSON.stringify(db.all("SELECT * FROM audit_log WHERE action_key LIKE 'payroll.%' OR action_key LIKE 'expense.%'"));
  assert.ok(!audits.includes('350000') && !audits.includes('Omar'), 'the activity log says nothing about who or how much');

  const roles = await ok(api.call('roles.list', {}));
  const set = await api.call('roles.setLevel', { roleId: roles.find((r) => r.key === 'manager')!.id, action: 'payroll.manage', level: 'allowed' });
  assert.equal(!set.ok && set.error.code, 'conflict', 'payroll can’t be given to another role');
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  for (const m of ['payroll.list', 'payroll.people'] as const) {
    const r = await api.call(m, {} as never);
    assert.equal(!r.ok && r.error.code, 'denied');
  }
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  await ok(api.call('payroll.delete', { id: entry.id, reason: 'typo' }));
  assert.equal((await ok(api.call('report.sales', { range: { from: today(), to: today() } }))).summary.expensesFils, 0);
});

test('the drawer opens on every completed sale by default, on cash only, or never', async () => {
  const { api } = await shop();
  const { id } = await ok(api.call('inv.saveProduct', { id: null, product: { nameEn: 'Sock', variants: [{ id: null, size: '', color: '', barcode: '', costFils: 0, priceFils: 1000, reorderLevel: 0, openingQty: 9 }] } as never }));
  const vid = (await ok(api.call('inv.product', { id }))).product.variants[0].id;
  await ok(api.call('shift.open', { openingCashFils: 0 }));
  const status = await ok(api.call('app.status', undefined));
  assert.equal(status.settings.printer.drawerMode, 'every');
  const sell = async (method: 'card' | 'cash') => {
    const r = await ok(api.call('sale.complete', { sale: sale([{ variantId: vid, quickButtonId: null, qty: 1, unitPriceFils: 1000, discount: null }], [{ method, amountFils: 1000 }]), tokens: [] }));
    drawerPulses.length = 0;
    printed.length = 0;
    const p = await ok(api.call('print.sale', { saleId: r.id, receipt: false }));
    return p.drawer;
  };
  assert.equal(await sell('card'), true, 'a card sale opens the drawer too');
  assert.equal(drawerPulses.length, 1);
  const printer = { ...status.settings.printer, transport: 'raw' as const, printerName: 'POS-80', drawerMode: 'cash' as const };
  await ok(api.call('settings.update', { key: 'printer', value: printer }));
  assert.equal(await sell('card'), false);
  assert.equal(await sell('cash'), true);
  await ok(api.call('settings.update', { key: 'printer', value: { ...printer, drawerMode: 'never' } }));
  assert.equal(await sell('cash'), false);
  await ok(api.call('print.testDrawer', {}));
  assert.equal(drawerPulses.length, 1, 'the test button opens it');
});

test('printer settings: typed paper width and a COM port for the drawer', async () => {
  const { api } = await shop();
  const base = (await ok(api.call('app.status', undefined))).settings.printer;
  const r = await ok(api.call('settings.update', { key: 'printer', value: { ...base, paperWidthMm: 76, drawerPort: 'com3' } }));
  assert.equal(r.printer.paperWidthMm, 76);
  assert.equal(r.printer.drawerPort, 'COM3');
  for (const bad of [{ paperWidthMm: 30 }, { paperWidthMm: 200 }, { paperWidthMm: 70.5 }, { drawerPort: 'LPT1' }]) {
    const x = await api.call('settings.update', { key: 'printer', value: { ...base, ...bad } });
    assert.equal(!x.ok && x.error.code, 'invalid_input', JSON.stringify(bad));
  }
  assert.equal(dotsForPaper(80), 576);
  assert.equal(dotsForPaper(58), 384);
  assert.equal(printableWidthMm(76), 68);
  assert.equal(dotsForPaper(76) % 8, 0);
});

test('existing staff get usernames from their names when the app updates', () => {
  const raw = new DatabaseSync(':memory:');
  const db = wrapDb(raw as unknown as RawDatabase);
  db.exec('PRAGMA foreign_keys = ON');
  for (let v = 0; v < 9; v++) db.exec(MIGRATIONS[v]);
  db.exec('PRAGMA user_version = 9');
  db.run("INSERT INTO roles (key, name_en, name_ar, is_builtin, is_admin) VALUES ('admin', 'Admin', 'مدير', 1, 1)");
  for (const [name, lookup] of [['Hosam Hamzah', 'a'], ['Omar', 'b'], ['omar', 'c'], ['سارة', 'd']]) {
    db.run('INSERT INTO users (name, role_id, code_lookup, code_hash) VALUES (?, 1, ?, ?)', name, lookup, 'x');
  }
  migrate(db);
  assert.deepEqual(db.all<{ username: string }>('SELECT username FROM users ORDER BY id').map((u) => u.username), ['hosam.hamzah', 'omar', 'omar3', 'سارة']);
  assert.ok(db.get("SELECT 1 AS x FROM expense_categories WHERE kind = 'payroll'"));
});

test('sign-in forgives how the username is typed, and a PIN can show its username', async () => {
  const s = await setupStore();
  const { api } = s;
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  const rep = roles.find((r) => r.key === 'sales_rep')!.id;
  await ok(api.call('users.create', { name: 'Sara Ali', roleId: rep, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(api.call('users.create', { name: 'Omar', roleId: rep, language: 'ar', commissionBp: 0, code: '7777' }));
  await ok(api.call('users.create', { name: 'Omar', roleId: rep, language: 'ar', commissionBp: 0, code: '7777' }));
  await ok(api.call('auth.logout', undefined));
  for (const typed of ['sara.ali', 'Sara Ali', 'saraali', ' SARA-ALI ']) {
    const r = await ok(api.call('auth.login', { username: typed, code: '5555' }));
    assert.equal(r.session?.userName, 'Sara Ali', typed);
  }
  // Two people named Omar: "Omar" is the first one's username, so it is exact; the name alone isn't used for the second.
  assert.equal((await ok(api.call('auth.login', { username: 'omar2', code: '7777' }))).session?.userName, 'Omar');
  await ok(api.call('auth.logout', undefined));
  assert.equal((await ok(api.call('auth.usernameFor', { code: '5555' }))).username, 'sara.ali');
  assert.equal((await ok(api.call('auth.usernameFor', { code: '1234' }))).username, 'hosam');
  const shared = await api.call('auth.usernameFor', { code: '7777' });
  assert.equal(!shared.ok && shared.error.code, 'invalid_code', 'a PIN two people share shows nothing');
  const wrong = await api.call('auth.usernameFor', { code: '0000' });
  assert.equal(!wrong.ok && wrong.error.code, 'invalid_code');
});

test('labels go straight to the chosen label printer at a custom size', async () => {
  const { api } = await shop();
  const { labelJobs } = await import('./helpers.ts');
  labelJobs.length = 0;
  assert.deepEqual((await ok(api.call('labels.printers', {}))).map((p) => p.name), ['Receipt printer']);
  await ok(api.call('labels.print', { html: '<p>x</p>', printer: 'Receipt printer', pageMm: { w: 40, h: 30 } }));
  assert.deepEqual(labelJobs[0].opts, { printer: 'Receipt printer', pageMm: { w: 40, h: 30 } });
  const gone = await api.call('labels.print', { html: '<p>x</p>', printer: 'Xprinter XP-365B', pageMm: { w: 40, h: 30 } });
  assert.equal(!gone.ok && gone.error.code, 'conflict', 'a printer that isn’t connected is reported');
  const big = await api.call('labels.print', { html: '<p>x</p>', printer: null, pageMm: { w: 200, h: 30 } });
  assert.equal(!big.ok && big.error.code, 'invalid_input');
  await ok(api.call('labels.print', { html: '<p>x</p>', printer: null, pageMm: null }));
  assert.deepEqual(labelJobs[1].opts, { printer: null, pageMm: null });
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('labels.printers', {});
  assert.equal(!rep.ok && rep.error.code, 'approval_required');
});

test('TSPL label job: size, gap, one picture per label with its copies, black dots as 0 bits', async () => {
  const { tsplJob, tsplBitmap } = await import('../../src/main/printing/tspl.ts');
  const img = { width: 10, height: 2, dots: Uint8Array.from([1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) };
  const bm = tsplBitmap(img);
  assert.equal(bm.widthBytes, 2);
  assert.deepEqual([...bm.data], [0b01111111, 0b00111111, 0xff, 0xff]);
  const job = Buffer.from(tsplJob([{ img, copies: 3 }, { img, copies: 1 }], { widthMm: 40, heightMm: 30, gapMm: 2, flip: false })).toString('latin1');
  assert.match(job, /^SIZE 40 mm,30 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1,0\r\n/);
  assert.equal(job.match(/BITMAP 0,0,2,2,0,/g)?.length, 2);
  assert.match(job, /PRINT 1,3\r\n[\s\S]*PRINT 1,1\r\n$/);
  assert.match(Buffer.from(tsplJob([{ img, copies: 1 }], { widthMm: 40, heightMm: 30, gapMm: 2, flip: true })).toString('latin1'), /DIRECTION 0,0/);
});

test('direct label printing checks the printer, size and counts', async () => {
  const { api } = await shop();
  const { labelJobs } = await import('./helpers.ts');
  labelJobs.length = 0;
  const base = { printer: 'Receipt printer', widthMm: 40, heightMm: 30, gapMm: 2, flip: false, labels: [{ html: '<p>a</p>', copies: 5 }] };
  await ok(api.call('labels.printDirect', base));
  assert.equal(labelJobs.length, 1);
  for (const bad of [{ printer: 'Nope' }, { widthMm: 10 }, { gapMm: 20 }, { labels: [] }, { labels: [{ html: 'x', copies: 0 }] }]) {
    const r = await api.call('labels.printDirect', { ...base, ...bad });
    assert.ok(!r.ok, JSON.stringify(bad));
  }
});
