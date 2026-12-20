// Receipt layout (the blocks the owner arranges in the receipt designer) and the HTML it prints as.
// The same HTML is used for the on-screen preview, the printer and "Save as PDF".
import type { CurrencyFormat, Digits } from './money.ts';
import { formatMoney, localizeDigits } from './money.ts';
import type { StoreInfo } from './types.ts';
import type { PaymentMethod, Receipt, ShiftReport } from './sales.ts';
import { barcodeSvg } from './barcodeSvg.ts';

export const RECEIPT_BLOCK_TYPES = [
  'logo', 'storeName', 'address', 'phone', 'taxNumber', 'title', 'receiptNo', 'dateTime', 'cashier', 'rep',
  'customer', 'items', 'totals', 'payments', 'barcode', 'returnPolicy', 'text', 'thankYou', 'divider',
] as const;
export type ReceiptBlockType = (typeof RECEIPT_BLOCK_TYPES)[number];

export interface ReceiptBlock {
  id: string;
  type: ReceiptBlockType;
  show: boolean;
  align: 'start' | 'center' | 'end';
  size: 's' | 'm' | 'l';
  bold: boolean;
  /** For text-like blocks (policy, custom text, thank-you). */
  textEn?: string;
  textAr?: string;
  /** Items block: show size/color and price per piece. */
  detail?: boolean;
}

export type ReceiptLanguage = 'en' | 'ar' | 'both';

export interface PrintSettings {
  /** none: don't print; driver: Windows printer driver; network: ESC/POS over IP; raw: ESC/POS through a Windows printer. */
  transport: 'none' | 'driver' | 'network' | 'raw';
  printerName: string;
  host: string;
  port: number;
  /** Paper width in millimetres (40–112; 80 and 58 are the common rolls). */
  paperWidthMm: number;
  language: ReceiptLanguage;
  autoPrint: boolean;
  copies: number;
  /** Kept for older saved settings; drawerMode decides. */
  openDrawerOnCash: boolean;
  /** When the cash drawer opens by itself after a sale. */
  drawerMode: DrawerMode;
  /** A drawer plugged straight into the computer (USB-serial / COM port), e.g. "COM3". Empty = through the printer. */
  drawerPort: string;
  cut: boolean;
  blocks: ReceiptBlock[];
}

const b = (id: string, type: ReceiptBlockType, extra: Partial<ReceiptBlock> = {}): ReceiptBlock => ({
  id, type, show: true, align: 'start', size: 'm', bold: false, ...extra,
});

export const DEFAULT_BLOCKS: ReceiptBlock[] = [
  b('logo', 'logo', { align: 'center' }),
  b('store', 'storeName', { align: 'center', size: 'l', bold: true }),
  b('address', 'address', { align: 'center', size: 's' }),
  b('phone', 'phone', { align: 'center', size: 's' }),
  b('tax', 'taxNumber', { align: 'center', size: 's', show: false }),
  b('d1', 'divider'),
  b('title', 'title', { align: 'center', bold: true }),
  b('no', 'receiptNo'),
  b('date', 'dateTime'),
  b('cashier', 'cashier', { size: 's' }),
  b('rep', 'rep', { size: 's' }),
  b('customer', 'customer', { size: 's' }),
  b('d2', 'divider'),
  b('items', 'items', { detail: true }),
  b('d3', 'divider'),
  b('totals', 'totals'),
  b('payments', 'payments', { size: 's' }),
  b('d4', 'divider'),
  b('policy', 'returnPolicy', { align: 'center', size: 's', textEn: 'Returns and exchanges within 3 days with this receipt.', textAr: 'الإرجاع والاستبدال خلال ٣ أيام مع هذه الفاتورة.' }),
  b('barcode', 'barcode', { align: 'center' }),
  b('thanks', 'thankYou', { align: 'center', bold: true, textEn: 'Thank you for shopping with us', textAr: 'شكراً لتسوقكم معنا' }),
];

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  transport: 'none',
  printerName: '',
  host: '',
  port: 9100,
  paperWidthMm: 80,
  language: 'ar',
  autoPrint: true,
  copies: 1,
  openDrawerOnCash: true,
  drawerMode: 'every',
  drawerPort: '',
  cut: true,
  blocks: DEFAULT_BLOCKS,
};

export type DrawerMode = 'every' | 'cash' | 'never';
export const DRAWER_MODES: readonly DrawerMode[] = ['every', 'cash', 'never'];
export const MIN_PAPER_MM = 40;
export const MAX_PAPER_MM = 112;

/** The paper width to use: a whole number of millimetres within the supported range (80 when unknown). */
export function paperMm(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= MIN_PAPER_MM && n <= MAX_PAPER_MM ? n : 80;
}

/** Printer dots across the printable area at 203 dpi (8 dots per mm), a whole number of bytes. */
export function dotsForPaper(paperWidthMm: number): number {
  return Math.floor((printableWidthMm(paperWidthMm) * 8) / 8) * 8;
}

export interface RefundReceipt {
  refundNo: number;
  createdAt: string;
  saleReceiptNo: number;
  userName: string;
  method: PaymentMethod;
  totalFils: number;
  creditCode: string | null;
  reason: string;
  lines: { nameEn: string; nameAr: string; size: string; color: string; qty: number; amountFils: number }[];
}

export type ReceiptDoc =
  | { kind: 'sale'; receipt: Receipt; copy?: boolean }
  | { kind: 'refund'; refund: RefundReceipt }
  | { kind: 'shift'; report: ShiftReport; final: boolean }
  | { kind: 'test' };

export interface ReceiptContext {
  store: StoreInfo;
  logoDataUrl: string | null;
  currency: CurrencyFormat;
  digits: Digits;
  /** Printed time for documents that have none (test page). */
  now: string;
}

/** Printable width (mm) for the paper; thermal heads leave a margin on each side. */
/** The width a thermal printer can print on: the paper less its side margins (80 → 72 mm, 58 → 48 mm). */
export function printableWidthMm(paper: number): number {
  const mm = paperMm(paper);
  return Math.max(mm - (mm >= 70 ? 8 : 10), 30);
}

const L = {
  receipt: ['Receipt', 'فاتورة'],
  copy: ['Copy', 'نسخة'],
  refund: ['Refund', 'مرتجع'],
  no: ['No.', 'رقم'],
  date: ['Date', 'التاريخ'],
  cashier: ['Cashier', 'الكاشير'],
  rep: ['Sold by', 'البائع'],
  customer: ['Customer', 'الزبون'],
  subtotal: ['Subtotal', 'المجموع'],
  discount: ['Discount', 'الخصم'],
  total: ['Total', 'الإجمالي'],
  tax: ['Tax included', 'شامل الضريبة'],
  change: ['Change', 'الباقي'],
  tendered: ['Received', 'المستلم'],
  forReceipt: ['For receipt', 'عن الفاتورة'],
  creditCode: ['Store credit code', 'رمز رصيد المتجر'],
  reason: ['Reason', 'السبب'],
  test: ['Test print', 'طباعة تجريبية'],
  testOk: ['If you can read this, the printer works.', 'إذا كنت تقرأ هذا فالطابعة تعمل.'],
  x: ['Shift totals (X)', 'مجاميع الوردية (X)'],
  z: ['End of day (Z)', 'نهاية اليوم (Z)'],
  sales: ['Sales', 'المبيعات'],
  items: ['Items sold', 'القطع المباعة'],
  refunds: ['Returns', 'المرتجعات'],
  net: ['Net sales', 'صافي المبيعات'],
  opening: ['Starting cash', 'نقد البداية'],
  cashSales: ['Cash sales', 'مبيعات نقدية'],
  cashRefunds: ['Cash returns', 'مرتجعات نقدية'],
  payIn: ['Cash in', 'نقد مُدخل'],
  payOut: ['Cash out', 'نقد مُخرج'],
  cashBack: ['Cash back', 'نقد مصروف'],
  expected: ['Expected cash', 'النقد المتوقع'],
  counted: ['Counted', 'المعدود'],
  difference: ['Difference', 'الفرق'],
  voided: ['Cancelled sales', 'مبيعات ملغاة'],
  cash: ['Cash', 'نقداً'],
  card: ['Card', 'بطاقة'],
  cliq: ['CliQ', 'كليك'],
  wallet: ['E-wallet', 'محفظة إلكترونية'],
  credit: ['Store credit', 'رصيد المتجر'],
} as const;

const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Builds the full HTML page for a receipt, refund slip, shift report or test page. */
export function buildReceiptHtml(doc: ReceiptDoc, settings: Pick<PrintSettings, 'paperWidthMm' | 'language' | 'blocks'>, ctx: ReceiptContext): string {
  const lang = settings.language;
  const digits: Digits = lang === 'en' ? 'western' : ctx.digits;
  const label = (k: keyof typeof L) => (lang === 'en' ? L[k][0] : lang === 'ar' ? L[k][1] : `${L[k][0]} · ${L[k][1]}`);
  const text = (en = '', ar = '') => (lang === 'en' ? en || ar : lang === 'ar' ? ar || en : en && ar && en !== ar ? `${en}<br>${ar}` : en || ar);
  const name = (x: { nameEn: string; nameAr: string }) => text(esc(x.nameEn), esc(x.nameAr));
  const money = (f: number) => formatMoney(f, ctx.currency, { language: lang === 'ar' ? 'ar' : 'en', digits });
  const num = (n: number | string) => localizeDigits(String(n), digits);
  const when = (iso: string) => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return num(`${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`);
  };
  const row = (left: string, right: string, cls = '') => `<div class="row ${cls}"><span>${left}</span><span class="n">${right}</span></div>`;
  const store = ctx.store;
  const out: string[] = [];

  const titleFor = () =>
    doc.kind === 'sale' ? label('receipt') + (doc.copy ? ` (${label('copy')})` : '') : doc.kind === 'refund' ? label('refund') : doc.kind === 'shift' ? label(doc.final ? 'z' : 'x') : label('test');

  for (const blk of settings.blocks) {
    if (!blk.show) continue;
    const cls = `b a-${blk.align} s-${blk.size}${blk.bold ? ' bold' : ''}`;
    const push = (html: string) => html && out.push(`<div class="${cls}">${html}</div>`);
    switch (blk.type) {
      case 'logo':
        if (ctx.logoDataUrl) push(`<img class="logo" src="${ctx.logoDataUrl}" alt="">`);
        break;
      case 'storeName':
        push(text(esc(store.name), esc(store.nameAr)));
        break;
      case 'address':
        push(text(esc(store.address), esc(store.addressAr)));
        break;
      case 'phone':
        if (store.phone) push(`<span dir="ltr">${esc(num(store.phone))}</span>`);
        break;
      case 'taxNumber':
        if (store.taxNumber) push(`${lang === 'en' ? 'Tax no.' : lang === 'ar' ? 'الرقم الضريبي' : 'Tax no. · الرقم الضريبي'} ${esc(num(store.taxNumber))}`);
        break;
      case 'divider':
        out.push('<hr>');
        break;
      case 'title':
        push(titleFor());
        break;
      case 'receiptNo':
        if (doc.kind === 'sale') push(row(label('no'), num(doc.receipt.receiptNo)));
        if (doc.kind === 'refund') push(row(label('no'), num(doc.refund.refundNo)) + row(label('forReceipt'), num(doc.refund.saleReceiptNo)));
        break;
      case 'dateTime':
        push(row(label('date'), when(doc.kind === 'sale' ? doc.receipt.createdAt : doc.kind === 'refund' ? doc.refund.createdAt : doc.kind === 'shift' ? doc.report.closedAt ?? ctx.now : ctx.now)));
        break;
      case 'cashier':
        if (doc.kind === 'sale') push(row(label('cashier'), esc(doc.receipt.cashierName)));
        if (doc.kind === 'refund') push(row(label('cashier'), esc(doc.refund.userName)));
        if (doc.kind === 'shift') push(row(label('cashier'), esc(doc.report.closedBy ?? doc.report.openedBy)));
        break;
      case 'rep':
        if (doc.kind === 'sale' && doc.receipt.repName !== doc.receipt.cashierName) push(row(label('rep'), esc(doc.receipt.repName)));
        break;
      case 'customer':
        if (doc.kind === 'sale' && (doc.receipt.customerName || doc.receipt.customerPhone)) {
          push(row(label('customer'), esc([doc.receipt.customerName, num(doc.receipt.customerPhone)].filter(Boolean).join(' '))));
        }
        break;
      case 'items':
        if (doc.kind === 'sale') {
          push(
            doc.receipt.lines
              .map((l) => {
                const variant = [l.size, l.color].filter(Boolean).join(' / ');
                const off = l.lineDiscountFils + (l.unitPriceFils < l.listPriceFils ? (l.listPriceFils - l.unitPriceFils) * l.qty : 0);
                return `<div class="item"><div class="iname">${name(l)}${blk.detail && variant ? ` <span class="muted">${esc(variant)}</span>` : ''}</div>${row(
                  blk.detail ? `${num(l.qty)} × ${money(l.listPriceFils)}` : `× ${num(l.qty)}`,
                  money(l.listPriceFils * l.qty),
                )}${off > 0 ? row(label('discount'), `−${money(off)}`, 'muted') : ''}</div>`;
              })
              .join(''),
          );
        }
        if (doc.kind === 'refund') {
          push(doc.refund.lines.map((l) => `<div class="item"><div class="iname">${name(l)} <span class="muted">${esc([l.size, l.color].filter(Boolean).join(' / '))}</span></div>${row(`× ${num(l.qty)}`, money(l.amountFils))}</div>`).join(''));
        }
        break;
      case 'totals':
        if (doc.kind === 'sale') {
          const r = doc.receipt;
          const listTotal = r.lines.reduce((s, l) => s + l.listPriceFils * l.qty, 0);
          let html = '';
          if (listTotal !== r.totalFils) html += row(label('subtotal'), money(listTotal)) + row(label('discount'), `−${money(listTotal - r.totalFils)}`);
          html += row(label('total'), money(r.totalFils), 'total');
          if (r.taxFils > 0) html += row(label('tax'), money(r.taxFils), 'muted');
          push(html);
        }
        if (doc.kind === 'refund') {
          push(row(label('total'), `−${money(doc.refund.totalFils)}`, 'total') + row(label(doc.refund.method), money(doc.refund.totalFils)) + (doc.refund.reason ? row(label('reason'), esc(doc.refund.reason)) : ''));
          if (doc.refund.creditCode) push(`<div class="credit">${label('creditCode')}<div class="code">${num(doc.refund.creditCode)}</div></div>`);
        }
        if (doc.kind === 'shift') {
          const r = doc.report;
          push(
            row(label('sales'), num(r.salesCount)) + row(label('items'), num(r.itemsSold)) + row(label('discount'), `−${money(r.discountFils)}`) +
            row(label('refunds'), `−${money(r.refundsTotalFils)}`) + row(label('net'), money(r.netFils), 'total') +
            (r.voidedCount ? row(label('voided'), num(r.voidedCount)) : '') + '<hr>' +
            r.byMethod.map((m) => row(label(m.method), money(m.salesFils - m.refundsFils))).join('') + '<hr>' +
            row(label('opening'), money(r.openingCashFils)) + row(label('cashSales'), money(r.cashSalesFils)) + row(label('cashRefunds'), `−${money(r.cashRefundsFils)}`) +
            row(label('payIn'), money(r.payInFils)) + row(label('payOut'), `−${money(r.payOutFils)}`) + row(label('cashBack'), `−${money(r.cashBackFils)}`) +
            row(label('expected'), money(r.expectedCashFils), 'total') +
            (r.countedCashFils !== null ? row(label('counted'), money(r.countedCashFils)) : '') +
            (r.differenceFils !== null ? row(label('difference'), money(r.differenceFils), 'bold') : ''),
          );
        }
        if (doc.kind === 'test') push(`${label('testOk')}<br>${row(label('total'), money(12500), 'total')}`);
        break;
      case 'payments':
        if (doc.kind === 'sale') {
          push(
            doc.receipt.payments
              .map((p) => row(`${label(p.method)}${p.creditCode ? ` ${num(p.creditCode)}` : ''}`, money(p.method === 'cash' && p.tenderedFils ? p.tenderedFils : p.amountFils)))
              .join('') + (doc.receipt.changeFils > 0 ? row(label('change'), money(doc.receipt.changeFils), 'bold') : ''),
          );
        }
        break;
      case 'barcode': {
        const code = doc.kind === 'sale' ? `R${doc.receipt.receiptNo}` : doc.kind === 'refund' && doc.refund.creditCode ? doc.refund.creditCode : '';
        if (code) push(`<div class="bc">${barcodeSvg(code, { width: '100%', height: '100%' })}</div><div class="bctext">${esc(code)}</div>`);
        break;
      }
      case 'returnPolicy':
        if (doc.kind === 'sale') push(text(esc(blk.textEn ?? ''), esc(blk.textAr ?? '')));
        break;
      case 'text':
      case 'thankYou':
        if (doc.kind !== 'shift') push(text(esc(blk.textEn ?? ''), esc(blk.textAr ?? '')));
        break;
    }
  }

  const width = printableWidthMm(settings.paperWidthMm);
  const small = paperMm(settings.paperWidthMm) < 70;
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'ar'}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
@page { size: ${paperMm(settings.paperWidthMm)}mm auto; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #000; }
body { width: ${width}mm; margin: 0 auto; padding: 2mm 0 4mm; font-family: Tahoma, 'Segoe UI', Arial, sans-serif; font-size: ${small ? 11 : 12.5}px; line-height: 1.35; -webkit-print-color-adjust: exact; }
.b { margin: 1px 0; }
.a-start { text-align: start; } .a-center { text-align: center; } .a-end { text-align: end; }
.s-s { font-size: 0.86em; } .s-m { font-size: 1em; } .s-l { font-size: 1.35em; }
.bold { font-weight: 700; }
.row { display: flex; justify-content: space-between; gap: 2mm; text-align: start; }
.row .n { white-space: nowrap; font-variant-numeric: tabular-nums; direction: ltr; unicode-bidi: isolate; }
.row.total { font-size: 1.3em; font-weight: 700; margin-top: 1mm; }
.row.bold { font-weight: 700; }
.muted { color: #333; font-size: 0.9em; }
.item { margin-bottom: 1.2mm; }
.iname { font-weight: 600; text-align: start; }
hr { border: 0; border-top: 1px dashed #000; margin: 1.6mm 0; }
.logo { max-width: 60%; max-height: 22mm; filter: grayscale(1) contrast(1.6); }
.bc { height: ${small ? 10 : 12}mm; width: ${small ? 40 : 52}mm; margin: 1mm auto 0; direction: ltr; }
.bc svg { display: block; }
.bctext { font-size: 0.85em; letter-spacing: 0.08em; direction: ltr; }
.credit { margin-top: 2mm; padding: 2mm; border: 1px solid #000; text-align: center; }
.credit .code { font-size: 1.6em; font-weight: 700; letter-spacing: 0.12em; direction: ltr; }
</style></head><body>${out.join('\n')}</body></html>`;
}
