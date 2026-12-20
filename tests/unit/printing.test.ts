import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { ok, setupStore, printed, drawerPulses } from './helpers.ts';
import { bgraToMono, ESC_DRAWER, rasterCommands, receiptJob, trimBottom } from '../../src/main/printing/escpos.ts';
import { sendToNetworkPrinter } from '../../src/main/printing/network.ts';
import { buildReceiptHtml, DEFAULT_BLOCKS, type ReceiptContext } from '../../src/shared/receipt.ts';
import { DEFAULT_CURRENCY } from '../../src/shared/money.ts';
import type { Receipt } from '../../src/shared/sales.ts';

test('black-and-white conversion treats transparent pixels as paper', () => {
  // Two pixels: opaque black, fully transparent black.
  const img = bgraToMono(Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0), 2, 1);
  assert.deepEqual([...img.dots], [1, 0]);
});

test('raster command packs 8 dots per byte, row by row, in bands', () => {
  const dots = new Uint8Array(10 * 3);
  dots[0] = 1; // row 0, x 0
  dots[9] = 1; // row 0, x 9
  dots[2 * 10 + 7] = 1; // row 2, x 7
  const bytes = rasterCommands({ width: 10, height: 3, dots }, 2);
  // band 1: 2 rows of 2 bytes; band 2: 1 row
  assert.deepEqual([...bytes.subarray(0, 8)], [0x1d, 0x76, 0x30, 0, 2, 0, 2, 0]);
  assert.deepEqual([...bytes.subarray(8, 12)], [0x80, 0x40, 0, 0]);
  assert.deepEqual([...bytes.subarray(12, 20)], [0x1d, 0x76, 0x30, 0, 2, 0, 1, 0]);
  assert.deepEqual([...bytes.subarray(20)], [0x01, 0]);
});

test('blank paper at the bottom is trimmed, and jobs open the drawer and cut', () => {
  const dots = new Uint8Array(8 * 5);
  dots[8] = 1; // row 1
  assert.equal(trimBottom({ width: 8, height: 5, dots }).height, 2);
  const job = receiptJob({ width: 8, height: 5, dots }, { copies: 2, cut: true, drawer: true });
  const hex = Buffer.from(job).toString('hex');
  assert.ok(hex.startsWith('1b40' + Buffer.from(ESC_DRAWER).toString('hex')));
  assert.equal(hex.split('1d5601').length - 1, 2, 'one cut per copy');
});

test('jobs reach a network printer byte for byte', async () => {
  const received: Buffer[] = [];
  const server = net.createServer((sock) => sock.on('data', (d) => received.push(Buffer.from(d))));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as net.AddressInfo).port;
  const data = Uint8Array.from({ length: 50_000 }, (_, i) => i % 256);
  await sendToNetworkPrinter('127.0.0.1', port, data);
  await new Promise((r) => setTimeout(r, 50));
  server.close();
  assert.deepEqual(Buffer.concat(received), Buffer.from(data));
  await assert.rejects(sendToNetworkPrinter('127.0.0.1', port, data, 500), /Could not reach|did not answer/);
});

const ctx: ReceiptContext = {
  store: { name: 'Hosam <Fashion>', nameAr: 'حسام للأزياء', address: 'Amman', addressAr: 'عمّان', phone: '0790000000', taxNumber: '' },
  logoDataUrl: null,
  currency: DEFAULT_CURRENCY,
  digits: 'western',
  now: '2026-12-08T10:00:00.000Z',
};

const receipt: Receipt = {
  id: 1, receiptNo: 42, createdAt: '2026-12-08T10:00:00.000Z', status: 'completed', cashierName: 'Hosam', repName: 'Omar',
  customerName: '', customerPhone: '',
  lines: [{ id: 1, nameEn: 'Oxford shirt', nameAr: 'قميص أكسفورد', size: 'M', color: 'Blue', barcode: '1', qty: 2, listPriceFils: 16000, unitPriceFils: 16000, lineDiscountFils: 3200, cartDiscountFils: 0, totalFils: 28800, returnedQty: 0 }],
  subtotalFils: 32000, discountFils: 3200, totalFils: 28800, taxFils: 0,
  payments: [{ method: 'cash', amountFils: 28800, tenderedFils: 30000, changeFils: 1200, creditCode: null }],
  changeFils: 1200, returnDaysLeft: 3,
};

test('receipts show items, discounts, totals, change and a scannable receipt number', () => {
  const html = buildReceiptHtml({ kind: 'sale', receipt }, { paperWidthMm: 80, language: 'en', blocks: DEFAULT_BLOCKS }, ctx);
  for (const s of ['Oxford shirt', 'M / Blue', '2 × 16.000 JD', '−3.200 JD', '28.800 JD', 'Change', '1.200 JD', 'Sold by', 'Omar', 'R42', '<svg']) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.ok(html.includes('Hosam &lt;Fashion&gt;'), 'store text is escaped');
  assert.ok(html.includes('width: 72mm'));
});

test('Arabic receipts are right-to-left with Arabic names and labels', () => {
  const html = buildReceiptHtml({ kind: 'sale', receipt }, { paperWidthMm: 58, language: 'ar', blocks: DEFAULT_BLOCKS }, { ...ctx, digits: 'arabic' });
  assert.ok(html.includes('dir="rtl"'));
  assert.ok(html.includes('قميص أكسفورد'));
  assert.ok(html.includes('الإجمالي'));
  assert.ok(html.includes('٢٨.٨٠٠ د.أ'));
  assert.ok(html.includes('width: 48mm'));
  const both = buildReceiptHtml({ kind: 'sale', receipt }, { paperWidthMm: 80, language: 'both', blocks: DEFAULT_BLOCKS }, ctx);
  assert.ok(both.includes('Oxford shirt<br>قميص أكسفورد'));
  assert.ok(both.includes('Total · الإجمالي'));
});

test('hidden blocks are left out', () => {
  const blocks = DEFAULT_BLOCKS.map((b) => (b.type === 'barcode' || b.type === 'thankYou' ? { ...b, show: false } : b));
  const html = buildReceiptHtml({ kind: 'sale', receipt }, { paperWidthMm: 80, language: 'en', blocks }, ctx);
  assert.ok(!html.includes('<svg'));
  assert.ok(!html.includes('Thank you'));
});

async function storeWithSale() {
  const s = await setupStore();
  const { api } = s;
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(api.call('settings.update', { key: 'printer', value: { ...(await ok(api.call('app.status', undefined))).settings.printer, transport: 'network', host: '127.0.0.1', port: 9100 } }));
  await ok(api.call('shift.open', { openingCashFils: 10000 }));
  const qb = (await ok(api.call('pos.quickButtons', undefined)))[0];
  const sale = (lines = 1) =>
    ok(api.call('sale.complete', { sale: { lines: [{ variantId: null, quickButtonId: qb.id, qty: lines, unitPriceFils: qb.amountFils, discount: null }], cartDiscount: null, payments: [{ method: 'cash', amountFils: qb.amountFils * lines }], repId: null, customerName: '', customerPhone: '', note: '' }, tokens: [] }));
  return { ...s, sale };
}

test('the first receipt is free and opens the drawer for cash; copies are reprints', async () => {
  const { api, sale } = await storeWithSale();
  printed.length = 0;
  const r = await sale();
  const first = await ok(api.call('print.sale', { saleId: r.id, receipt: true }));
  assert.deepEqual(first, { printed: true, drawer: true });
  assert.equal(printed.length, 1);
  assert.equal(printed[0].opts.openDrawer, true);
  assert.ok(printed[0].html.includes('R' + r.receiptNo));

  const again = await ok(api.call('print.sale', { saleId: r.id, receipt: true }));
  assert.equal(again.drawer, false, 'a reprint never opens the drawer');
  assert.ok(printed[1].html.includes('(نسخة)'), 'the copy is marked (receipts default to Arabic)');

  const r2 = await sale();
  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await api.call('print.sale', { saleId: r2.id, receipt: true });
  assert.equal(!rep.ok && rep.error.code, 'approval_required', 'someone else’s receipt is a reprint');
});

test('old sales are always copies; privacy view cannot print sales', async () => {
  const { api, sale, clock } = await storeWithSale();
  const r = await sale();
  clock.advance(6 * 60_000);
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  printed.length = 0;
  drawerPulses.length = 0;
  const later = await ok(api.call('print.sale', { saleId: r.id, receipt: false }));
  assert.equal(later.drawer, false, 'an old sale never opens the drawer');
  await ok(api.call('print.sale', { saleId: r.id, receipt: true }));
  assert.ok(printed[0].html.includes('(نسخة)'));
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  await ok(api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' }));
  const p = await api.call('print.sale', { saleId: r.id, receipt: true });
  assert.equal(!p.ok && p.error.code, 'denied');
  const pdf = await api.call('print.salePdf', { saleId: r.id });
  assert.equal(!pdf.ok && pdf.error.code, 'denied');
});

test('no receipt: only the drawer opens; cash in opens the drawer', async () => {
  const { api, sale } = await storeWithSale();
  drawerPulses.length = 0;
  const r = await sale();
  assert.deepEqual(await ok(api.call('print.sale', { saleId: r.id, receipt: false })), { printed: false, drawer: true });
  await ok(api.call('shift.cash', { kind: 'pay_in', amountFils: 1000, reason: 'float' }));
  assert.equal(drawerPulses.length, 2);
});

test('refund slips show the store credit code; shift reports and tests print', async () => {
  const { api, sale } = await storeWithSale();
  const r = await sale(2);
  const refund = await ok(api.call('refund.create', { saleId: r.id, items: [{ saleItemId: r.lines[0].id, qty: 1, restock: true }], method: 'credit', reason: 'size', exchange: false }));
  printed.length = 0;
  await ok(api.call('print.refund', { refundNo: refund.refundNo }));
  assert.ok(printed[0].html.includes(refund.creditCode!));
  const shift = (await ok(api.call('shift.current', undefined))).shift!;
  await ok(api.call('print.shift', { shiftId: shift.id }));
  assert.ok(printed[1].html.includes('Shift totals') || printed[1].html.includes('مجاميع'));
  await ok(api.call('print.test', {}));
  assert.equal(printed.length, 3);
});

test('printer and receipt settings are validated', async () => {
  const { api } = await setupStore();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const st = (await ok(api.call('app.status', undefined))).settings;
  const noHost = await api.call('settings.update', { key: 'printer', value: { ...st.printer, transport: 'network', host: '' } });
  assert.equal(!noHost.ok && noHost.error.code, 'invalid_input');
  const noItems = await api.call('settings.update', { key: 'receipt', value: { ...st.receipt, blocks: st.receipt.blocks.map((b) => (b.type === 'items' ? { ...b, show: false } : b)) } });
  assert.equal(!noItems.ok && noItems.error.code, 'invalid_input');
  const reordered = [...st.receipt.blocks].reverse();
  const saved = await ok(api.call('settings.update', { key: 'receipt', value: { language: 'both', blocks: reordered } }));
  assert.equal(saved.receipt.blocks[0].type, 'thankYou');
  assert.equal(saved.receipt.language, 'both');
});
