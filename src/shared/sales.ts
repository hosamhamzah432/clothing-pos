// Shared selling types and the cart pricing used by both the screen and the main process,
// so the total a cashier sees is exactly the total that is saved.

export type PaymentMethod = 'cash' | 'card' | 'cliq' | 'wallet' | 'credit';
export const PAYMENT_METHODS: readonly PaymentMethod[] = ['cash', 'card', 'cliq', 'wallet', 'credit'];
export type RefundMethod = Exclude<PaymentMethod, 'credit'> | 'credit';

export interface SalesSettings {
  returnDays: number;
  /** Discounts above this percent need the "discount above the limit" permission. */
  maxDiscountPct: number;
  /** Tax included in prices, in basis points (1600 = 16%). 0 = no tax shown. */
  taxRateBp: number;
  enabledMethods: PaymentMethod[];
  /** Sell items whose stock is 0 (the count may be wrong). */
  allowNegativeStock: boolean;
  /** A shift's cash may be off by this much before the checks flag it. */
  cashToleranceFils: number;
}

export const DEFAULT_SALES_SETTINGS: SalesSettings = {
  returnDays: 3,
  maxDiscountPct: 20,
  taxRateBp: 0,
  enabledMethods: ['cash', 'card', 'cliq', 'wallet', 'credit'],
  allowNegativeStock: true,
  cashToleranceFils: 1000,
};

/** pct: value in basis points (1000 = 10%). amount: value in fils. */
export interface Discount {
  kind: 'pct' | 'amount';
  value: number;
}

export interface CartLineInput {
  variantId: number | null;
  quickButtonId: number | null;
  qty: number;
  /** Price charged per piece before discounts. Differs from the list price only for a price override. */
  unitPriceFils: number;
  discount: Discount | null;
}

export interface PaymentInput {
  method: PaymentMethod;
  amountFils: number;
  /** Cash handed over (cash only); change = tendered − amount. */
  tenderedFils?: number;
  creditCode?: string;
  reference?: string;
}

export interface SaleInput {
  lines: CartLineInput[];
  cartDiscount: Discount | null;
  payments: PaymentInput[];
  repId: number | null;
  customerName: string;
  customerPhone: string;
  note: string;
}

export interface PricedLine {
  gross: number;
  lineDiscount: number;
  cartDiscount: number;
  total: number;
  /** Normal price × qty, and how much less than that the customer pays (line + cart discount + price cut). */
  listGross: number;
  totalOff: number;
}

export interface PricedCart {
  lines: PricedLine[];
  subtotal: number;
  lineDiscount: number;
  cartDiscount: number;
  total: number;
  tax: number;
  /** Largest discount given, as a percent of what it applied to. */
  maxDiscountPct: number;
}

/** True when any line ends up more than limitPct below its normal price (all discounts and price cuts together). */
export function isOverLimit(cart: PricedCart, limitPct: number): boolean {
  // Rounding a percent discount to whole fils may add up to 1 fils; that is not over the limit.
  return cart.lines.some((l) => l.totalOff > Math.ceil((l.listGross * limitPct) / 100));
}

/** Which lines are over the limit, by index. */
export function linesOverLimit(cart: PricedCart, limitPct: number): number[] {
  return cart.lines.flatMap((l, i) => (l.totalOff > Math.ceil((l.listGross * limitPct) / 100) ? [i] : []));
}

function discountOf(base: number, d: Discount | null): number {
  if (!d || base <= 0) return 0;
  if (d.kind === 'pct') return Math.min(base, Math.round((base * Math.min(Math.max(d.value, 0), 10000)) / 10000));
  return Math.min(base, Math.max(0, Math.trunc(d.value)));
}

/** Prices a cart. All amounts are whole fils; the cart discount is shared across lines in proportion. */
export function priceCart(
  lines: { unitPriceFils: number; qty: number; discount: Discount | null; listPriceFils?: number }[],
  cartDiscount: Discount | null,
  taxRateBp = 0,
): PricedCart {
  const priced = lines.map((l) => {
    const gross = l.unitPriceFils * l.qty;
    const lineDiscount = discountOf(gross, l.discount);
    return { gross, lineDiscount, net: gross - lineDiscount };
  });
  const base = priced.reduce((s, l) => s + l.net, 0);
  const cartDisc = discountOf(base, cartDiscount);

  // Share the cart discount by each line's net amount; give leftover fils to the largest lines.
  const shares = priced.map((l) => (base > 0 ? Math.floor((cartDisc * l.net) / base) : 0));
  let left = cartDisc - shares.reduce((s, x) => s + x, 0);
  const order = priced.map((_, i) => i).sort((a, b) => priced[b].net - priced[a].net);
  for (let k = 0; left > 0 && k < order.length * 2; k++) {
    const i = order[k % order.length];
    if (shares[i] < priced[i].net) {
      shares[i]++;
      left--;
    }
  }

  // The size of a discount, for the limit: a percent discount counts as the percent entered (rounding
  // to whole fils must not push it over); an amount counts as its share of what it was taken off.
  const pctOf = (d: Discount | null, applied: number, from: number) =>
    !d || applied === 0 ? 0 : d.kind === 'pct' ? Math.min(d.value, 10000) / 100 : from > 0 ? (applied / from) * 100 : 0;
  let maxPct = 0;
  priced.forEach((l, i) => (maxPct = Math.max(maxPct, pctOf(lines[i].discount, l.lineDiscount, l.gross))));
  maxPct = Math.max(maxPct, pctOf(cartDiscount, cartDisc, base));

  const out = priced.map((l, i) => {
    const listGross = (lines[i].listPriceFils ?? lines[i].unitPriceFils) * lines[i].qty;
    const total = l.net - shares[i];
    return { gross: l.gross, lineDiscount: l.lineDiscount, cartDiscount: shares[i], total, listGross, totalOff: Math.max(0, listGross - total) };
  });
  const total = out.reduce((s, l) => s + l.total, 0);
  return {
    lines: out,
    subtotal: priced.reduce((s, l) => s + l.gross, 0),
    lineDiscount: priced.reduce((s, l) => s + l.lineDiscount, 0),
    cartDiscount: cartDisc,
    total,
    tax: taxRateBp > 0 ? Math.round((total * taxRateBp) / (10000 + taxRateBp)) : 0,
    maxDiscountPct: Math.round(maxPct * 100) / 100,
  };
}

/** Refund for k more pieces of a line, given how many were already returned. Sums exactly to the line total. */
export function refundShare(lineTotal: number, qty: number, alreadyReturned: number, k: number): number {
  const upTo = (n: number) => Math.floor((lineTotal * n) / qty);
  return upTo(alreadyReturned + k) - upTo(alreadyReturned);
}

/** What an approval given at the till was for. A sale may only use it for exactly that. */
export type ApprovalScope =
  | { kind: 'line'; variantId: number | null; quickButtonId: number | null; qty: number; unitPriceFils: number; discount: Discount | null }
  | { kind: 'cart'; discount: Discount | null };

export function scopeKey(scope: ApprovalScope | null | undefined): string {
  if (!scope) return '';
  if (scope.kind === 'cart') return `cart|${scope.discount ? `${scope.discount.kind}:${scope.discount.value}` : '-'}`;
  const d = scope.discount ? `${scope.discount.kind}:${scope.discount.value}` : '-';
  return `line|${scope.variantId ?? '-'}|${scope.quickButtonId ?? '-'}|${scope.qty}|${scope.unitPriceFils}|${d}`;
}

export interface QuickButton {
  id: number;
  labelEn: string;
  labelAr: string;
  amountFils: number;
  categoryId: number | null;
  color: string;
  sortOrder: number;
  isActive: boolean;
}

export interface ReceiptLine {
  id: number;
  nameEn: string;
  nameAr: string;
  size: string;
  color: string;
  barcode: string;
  qty: number;
  listPriceFils: number;
  unitPriceFils: number;
  lineDiscountFils: number;
  cartDiscountFils: number;
  totalFils: number;
  returnedQty: number;
}

export interface Receipt {
  id: number;
  receiptNo: number;
  createdAt: string;
  status: 'completed' | 'voided';
  cashierName: string;
  repName: string;
  customerName: string;
  customerPhone: string;
  lines: ReceiptLine[];
  subtotalFils: number;
  discountFils: number;
  totalFils: number;
  taxFils: number;
  payments: { method: PaymentMethod; amountFils: number; tenderedFils: number; changeFils: number; creditCode: string | null }[];
  changeFils: number;
  /** Days left to return items, by the store's return period (0 = period over). */
  returnDaysLeft: number;
}

export interface RefundResult {
  refundNo: number;
  totalFils: number;
  method: RefundMethod;
  creditCode: string | null;
}

export interface HeldSale {
  id: number;
  label: string;
  userName: string;
  createdAt: string;
  itemCount: number;
  cart: unknown;
}

export interface ShiftReport {
  shiftId: number;
  openedAt: string;
  openedBy: string;
  closedAt: string | null;
  closedBy: string | null;
  openingCashFils: number;
  salesCount: number;
  itemsSold: number;
  grossFils: number;
  discountFils: number;
  salesTotalFils: number;
  refundsCount: number;
  refundsTotalFils: number;
  netFils: number;
  taxFils: number;
  voidedCount: number;
  byMethod: { method: PaymentMethod; salesFils: number; refundsFils: number }[];
  cashSalesFils: number;
  cashRefundsFils: number;
  payInFils: number;
  payOutFils: number;
  cashBackFils: number;
  noSaleCount: number;
  expectedCashFils: number;
  countedCashFils: number | null;
  differenceFils: number | null;
}
