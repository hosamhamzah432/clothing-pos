import type { Discount } from '../../../shared/sales.ts';

export interface CartLine {
  key: string;
  variantId: number | null;
  quickButtonId: number | null;
  nameEn: string;
  nameAr: string;
  size: string;
  color: string;
  barcode: string;
  listPriceFils: number;
  unitPriceFils: number;
  qty: number;
  discount: Discount | null;
  /** Stock when added; null for quick sale buttons. */
  stock: number | null;
  iconKey: string | null;
  color2: string | null;
}

export interface Cart {
  lines: CartLine[];
  cartDiscount: Discount | null;
  rep: { id: number; name: string } | null;
  customer: { name: string; phone: string };
  /** Approvals given while building this sale. */
  tokens: string[];
  /** Store credit from an exchange, ready to use as payment. */
  credit: { code: string; balanceFils: number } | null;
}

export const EMPTY_CART: Cart = { lines: [], cartDiscount: null, rep: null, customer: { name: '', phone: '' }, tokens: [], credit: null };

export type CartAction =
  | { type: 'add'; line: Omit<CartLine, 'key' | 'qty' | 'discount' | 'unitPriceFils'> & { qty?: number } }
  | { type: 'update'; key: string; patch: Partial<CartLine> }
  | { type: 'remove'; key: string }
  | { type: 'set'; cart: Cart }
  | { type: 'clear'; keepCredit?: boolean }
  | { type: 'cartDiscount'; discount: Discount | null }
  | { type: 'rep'; rep: Cart['rep'] }
  | { type: 'customer'; customer: Cart['customer'] }
  | { type: 'token'; token: string }
  | { type: 'credit'; credit: Cart['credit'] };

let seq = 0;

export function cartReducer(cart: Cart, a: CartAction): Cart {
  switch (a.type) {
    case 'add': {
      // Scanning the same item again adds a piece to its line (unless that line was changed by hand).
      const same = cart.lines.find(
        (l) => l.variantId === a.line.variantId && l.quickButtonId === a.line.quickButtonId && !l.discount && l.unitPriceFils === l.listPriceFils,
      );
      if (same) {
        return { ...cart, lines: cart.lines.map((l) => (l === same ? { ...l, qty: l.qty + (a.line.qty ?? 1) } : l)) };
      }
      const line: CartLine = { ...a.line, key: `l${++seq}`, qty: a.line.qty ?? 1, unitPriceFils: a.line.listPriceFils, discount: null };
      return { ...cart, lines: [...cart.lines, line] };
    }
    case 'update':
      return { ...cart, lines: cart.lines.map((l) => (l.key === a.key ? { ...l, ...a.patch } : l)) };
    case 'remove':
      return { ...cart, lines: cart.lines.filter((l) => l.key !== a.key) };
    case 'set':
      return a.cart;
    case 'clear':
      // Unused store credit from an exchange stays with the till until it is used.
      return a.keepCredit ? { ...EMPTY_CART, credit: cart.credit } : EMPTY_CART;
    case 'cartDiscount':
      return { ...cart, cartDiscount: a.discount };
    case 'rep':
      return { ...cart, rep: a.rep };
    case 'customer':
      return { ...cart, customer: a.customer };
    case 'token':
      return { ...cart, tokens: [...cart.tokens, a.token] };
    case 'credit':
      return { ...cart, credit: a.credit };
  }
}

/** A held cart comes back from storage as plain data; keep only what a cart can hold. */
export function restoreCart(data: unknown): Cart {
  const c = (data ?? {}) as Partial<Cart>;
  return {
    ...EMPTY_CART,
    lines: Array.isArray(c.lines) ? c.lines.map((l) => ({ ...l, key: `l${++seq}` })) : [],
    cartDiscount: c.cartDiscount ?? null,
    rep: c.rep ?? null,
    customer: c.customer ?? { name: '', phone: '' },
    credit: c.credit ?? null,
    // Approvals do not survive holding: they are tied to the moment they were given.
    tokens: [],
  };
}
