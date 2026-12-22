import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ActionKey, Level } from '../../../shared/permissions.ts';
import type { OpenShiftInfo, PosProduct } from '../../../shared/api.ts';
import type { Category, StockRow } from '../../../shared/inventory.ts';
import type { ApprovalScope, Discount, QuickButton, Receipt } from '../../../shared/sales.ts';
import { linesOverLimit, priceCart } from '../../../shared/sales.ts';
import { useApp, Cancelled } from '../../AppContext.tsx';
import { Icon } from '../../components/Icon.tsx';
import { CategoryBadge, ClothingGlyph } from '../../components/ClothingGlyph.tsx';
import { useScanner } from '../../hooks.ts';
import { localName, variantLabel } from '../inventory/names.ts';
import { cartReducer, EMPTY_CART, restoreCart, type CartLine } from './cart.ts';
import { CartDiscountDialog, CustomerDialog, HeldDialog, HoldDialog, LineDialog, SoldByDialog, VariantPicker } from './dialogs.tsx';
import { PayDialog } from './PayDialog.tsx';
import { ReceiptDialog } from './ReceiptDialog.tsx';
import { ReturnDialog } from './ReturnDialog.tsx';
import { RETURN_EVENT, takeReturnRequest } from './returnRequest.ts';
import { setCartBusy } from './cartState.ts';
import { ShiftMenu } from './ShiftMenu.tsx';

type Dialog =
  | { kind: 'line'; key: string }
  | { kind: 'variant'; product: PosProduct }
  | { kind: 'cartDiscount' }
  | { kind: 'customer' }
  | { kind: 'soldBy' }
  | { kind: 'hold' }
  | { kind: 'held' }
  | { kind: 'pay' }
  | { kind: 'receipt'; receipt: Receipt }
  | { kind: 'return'; receiptNo?: number }
  | null;

export function Checkout({ levels, shift, active, onShiftClosed }: { levels: Record<string, Level>; shift: OpenShiftInfo; active: boolean; onShiftClosed(): void }) {
  const { t, run, status, language, money, num, toast } = useApp();
  const [cart, dispatch] = useReducer(cartReducer, EMPTY_CART);
  const [categories, setCategories] = useState<Category[]>([]);
  const [quick, setQuick] = useState<QuickButton[]>([]);
  const [products, setProducts] = useState<PosProduct[] | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [heldCount, setHeldCount] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const settings = status.settings.sales;

  const can = (a: ActionKey) => levels[a] !== undefined && levels[a] !== 'denied';

  // "Return items" pressed on a receipt in Reports: open the return dialog with it. The till stays
  // mounted while other pages show, so it listens for the request as well as checking on start.
  useEffect(() => {
    if (Object.keys(levels).length === 0) return;
    const take = () => {
      const n = takeReturnRequest();
      if (n === null) return;
      if (can('refund.create') || can('exchange.create')) setDialog({ kind: 'return', receiptNo: n });
      else toast(t('error.denied'), 'error');
    };
    take();
    window.addEventListener(RETURN_EVENT, take);
    return () => window.removeEventListener(RETURN_EVENT, take);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levels]);

  useEffect(() => {
    run('inv.categories', {}).then(setCategories, () => setCategories([]));
    run('pos.quickButtons', undefined).then(setQuick, () => setQuick([]));
    run('held.list', undefined).then((h) => setHeldCount(h.length), () => undefined);
  }, [run]);

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(search.trim()), 200);
    return () => window.clearTimeout(id);
  }, [search]);

  useEffect(() => {
    run('pos.products', { categoryId, search: query }).then(setProducts, () => setProducts([]));
  }, [run, categoryId, query]);

  const catOf = useCallback((id: number | null) => categories.find((c) => c.id === id), [categories]);
  const priced = useMemo(() => priceCart(cart.lines, cart.cartDiscount, settings.taxRateBp), [cart.lines, cart.cartDiscount, settings.taxRateBp]);
  const lineScope = (l: Pick<CartLine, 'variantId' | 'quickButtonId' | 'qty' | 'unitPriceFils' | 'discount'>): ApprovalScope => ({
    kind: 'line', variantId: l.variantId, quickButtonId: l.quickButtonId, qty: l.qty, unitPriceFils: l.unitPriceFils, discount: l.discount,
  });

  /**
   * Makes sure the person may do these actions now. Asks for an approval code when needed and
   * keeps the approval for when the sale is saved. Returns false if it was refused or cancelled.
   */
  const ensure = useCallback(
    async (actions: ActionKey[], detail = '', alwaysRecord = false, scope: ApprovalScope | null = null): Promise<boolean> => {
      const needed = actions.filter((a) => levels[a] !== 'allowed');
      if (needed.some((a) => levels[a] === 'denied' || !levels[a])) {
        toast(t('error.denied'), 'error');
        return false;
      }
      if (needed.length === 0 && !alwaysRecord) return true;
      try {
        const { token } = await run('sale.authorize', { actions, detail, scope });
        if (token) dispatch({ type: 'token', token });
        return true;
      } catch (e) {
        if (!(e instanceof Cancelled)) {
          /* shown as a toast */
        }
        return false;
      }
    },
    [levels, run, t, toast],
  );

  const addVariant = useCallback(
    (p: { productId?: number; nameEn: string; nameAr: string; categoryId: number }, v: { variantId: number; size: string; color: string; barcode: string; priceFils: number; qtyOnHand: number }) => {
      const cat = catOf(p.categoryId);
      dispatch({
        type: 'add',
        line: {
          variantId: v.variantId, quickButtonId: null, nameEn: p.nameEn, nameAr: p.nameAr, size: v.size, color: v.color,
          barcode: v.barcode, listPriceFils: v.priceFils, stock: v.qtyOnHand, iconKey: cat?.iconKey ?? null, color2: cat?.color ?? null,
        },
      });
    },
    [catOf],
  );

  const addRow = useCallback(
    (r: StockRow) => {
      if (!r.isActive) return toast(t('error.denied'), 'error');
      addVariant({ nameEn: r.nameEn, nameAr: r.nameAr, categoryId: r.categoryId }, { variantId: r.variantId, size: r.size, color: r.color, barcode: r.barcode, priceFils: r.priceFils, qtyOnHand: r.qtyOnHand });
    },
    [addVariant, t, toast],
  );

  const scan = useCallback(
    async (code: string) => {
      try {
        const row = await run('inv.findBarcode', { barcode: code }, { quiet: true });
        if (row) {
          addRow(row);
          return true;
        }
      } catch {
        /* treated as not found */
      }
      toast(t('rcv.notFound', { code }), 'error');
      return false;
    },
    [run, addRow, toast, t],
  );

  useScanner((code) => void scan(code), active && dialog === null);

  const onSearchEnter = async () => {
    const q = search.trim();
    if (!q) return;
    const exact = await run('inv.findBarcode', { barcode: q }, { quiet: true }).catch(() => null);
    if (exact) {
      addRow(exact);
      setSearch('');
      return;
    }
    // Decide on the results for exactly what was typed, not the list still on screen.
    const fresh = await run('pos.products', { categoryId, search: q }, { quiet: true }).catch(() => [] as PosProduct[]);
    if (fresh.length === 1 && fresh[0].variants.length === 1) {
      addVariant(fresh[0], fresh[0].variants[0]);
      setSearch('');
      return;
    }
    if (fresh.length === 0) toast(t('rcv.notFound', { code: q }), 'error');
  };

  const pickProduct = (p: PosProduct) => {
    if (p.variants.length === 1) addVariant(p, p.variants[0]);
    else setDialog({ kind: 'variant', product: p });
  };

  const addQuick = async (q: QuickButton) => {
    if (!(await ensure(['sale.quick_button']))) return;
    const cat = catOf(q.categoryId);
    dispatch({
      type: 'add',
      line: {
        variantId: null, quickButtonId: q.id, nameEn: q.labelEn, nameAr: q.labelAr, size: '', color: '', barcode: '',
        listPriceFils: q.amountFils, stock: null, iconKey: cat?.iconKey ?? null, color2: q.color,
      },
    });
  };

  const changeQty = async (line: CartLine, qty: number) => {
    if (qty < line.qty) {
      const label = `${localName(line, 'en')} ${variantLabel(line)} ×${line.qty - qty}`;
      if (!(await ensure(['sale.void_line'], label, true))) return;
    }
    if (qty <= 0) dispatch({ type: 'remove', key: line.key });
    else dispatch({ type: 'update', key: line.key, patch: { qty } });
  };

  /** Changes a line, asking for approvals for exactly the new price, discount and quantity. */
  const applyLine = async (line: CartLine, patch: Pick<CartLine, 'qty' | 'unitPriceFils' | 'discount'>) => {
    const next = { ...line, ...patch };
    const lines = cart.lines.map((l) => (l.key === line.key ? next : l));
    const after = priceCart(lines, cart.cartDiscount);
    const over = linesOverLimit(after, settings.maxDiscountPct).includes(lines.indexOf(next));
    const actions: ActionKey[] = [];
    // Items saved without a price have their price typed at the till; that isn't a price change.
    if (next.unitPriceFils !== next.listPriceFils && next.listPriceFils > 0) actions.push('sale.price_override');
    if (next.discount) actions.push('sale.discount_line');
    if (over && !cart.cartDiscount) actions.push('sale.discount_over_limit');
    const fewer = next.qty < line.qty;
    if (fewer) actions.push('sale.void_line');
    const detail = `${localName(line, 'en')} ${variantLabel(line)}: qty ${line.qty}→${next.qty}, price ${line.unitPriceFils}→${next.unitPriceFils}, discount ${JSON.stringify(next.discount)}`;
    if (actions.length && !(await ensure(actions, detail, fewer, lineScope(next)))) return;
    // With a whole-sale discount, going over the limit is approved against that discount.
    if (over && cart.cartDiscount && !(await ensure(['sale.discount_over_limit'], detail, false, { kind: 'cart', discount: cart.cartDiscount }))) return;
    dispatch({ type: 'update', key: line.key, patch });
    setDialog(null);
  };

  const applyCartDiscount = async (d: Discount | null) => {
    if (d) {
      const actions: ActionKey[] = ['sale.discount_cart'];
      if (linesOverLimit(priceCart(cart.lines, d), settings.maxDiscountPct).length) actions.push('sale.discount_over_limit');
      if (!(await ensure(actions, `Cart discount ${JSON.stringify(d)}`, false, { kind: 'cart', discount: d }))) return;
    }
    dispatch({ type: 'cartDiscount', discount: d });
    setDialog(null);
  };

  const clearCart = async () => {
    if (cart.lines.length === 0) return dispatch({ type: 'clear', keepCredit: true });
    if (!window.confirm(t('pos.clearConfirm'))) return;
    if (!(await ensure(['sale.void_line'], `Cleared ${cart.lines.length} lines`, true))) return;
    dispatch({ type: 'clear', keepCredit: true });
  };

  const resume = async (id: number) => {
    if (cart.lines.length > 0 && !window.confirm(t('pos.resumeReplace'))) return;
    try {
      const { cart: data } = await run('held.resume', { id });
      dispatch({ type: 'set', cart: restoreCart(data) });
      setHeldCount((n) => Math.max(0, n - 1));
      setDialog(null);
    } catch {
      /* shown as a toast */
    }
  };

  // Keyboard: F2 search, F4 returns, F8 hold, F9 pay.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while any dialog is open (including the shift menu's and approval prompts), or off this page.
      if (!active || dialog || document.querySelector('.modal-backdrop')) return;
      if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'F9' && cart.lines.length) { e.preventDefault(); setDialog({ kind: 'pay' }); }
      else if (e.key === 'F8' && cart.lines.length && can('sale.hold')) { e.preventDefault(); setDialog({ kind: 'hold' }); }
      else if (e.key === 'F4' && (can('refund.create') || can('exchange.create'))) { e.preventDefault(); setDialog({ kind: 'return' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Tell the shop switch whether a sale is in progress.
  useEffect(() => {
    setCartBusy(cart.lines.length > 0 || dialog?.kind === 'pay');
    return () => setCartBusy(false);
  }, [cart.lines.length, dialog]);

  // An item saved without a price: ask for its price as soon as it lands in the cart.
  const askedPrice = useRef(new Set<string>());
  useEffect(() => {
    if (dialog) return;
    const open = cart.lines.find((l) => l.variantId !== null && l.listPriceFils === 0 && l.unitPriceFils === 0 && !askedPrice.current.has(l.key));
    if (open) {
      askedPrice.current.add(open.key);
      setDialog({ kind: 'line', key: open.key });
    }
  }, [cart.lines, dialog]);

  const editing = dialog?.kind === 'line' ? cart.lines.find((l) => l.key === dialog.key) : undefined;

  return (
    <div className="till">
      <section className="pos-browse">
        <div className="pos-top">
          <div className="search search-pos">
            <Icon name="search" size={20} />
            <input
              ref={searchRef}
              className="input"
              type="search"
              value={search}
              placeholder={t('pos.scan')}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void onSearchEnter(); } }}
              autoFocus
            />
          </div>
          {(can('refund.create') || can('exchange.create')) && (
            <button type="button" className="btn" onClick={() => setDialog({ kind: 'return' })}>{t('ret.title')} <kbd>F4</kbd></button>
          )}
          <ShiftMenu shift={shift} levels={levels} onClosed={onShiftClosed} />
        </div>

        <div className="chips pos-chips" role="tablist">
          <button type="button" role="tab" aria-selected={categoryId === null} className={categoryId === null ? 'chip on' : 'chip'} onClick={() => setCategoryId(null)}>{t('pos.all')}</button>
          {categories.filter((c) => !c.parentId).map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={categoryId === c.id} className={categoryId === c.id ? 'chip on' : 'chip'} onClick={() => setCategoryId(c.id)}>
              <CategoryBadge iconKey={c.iconKey} color={c.color} size={22} />
              {localName(c, language)}
            </button>
          ))}
        </div>

        <div className="pos-grid">
          {products === null ? null : products.length === 0 ? (
            <p className="muted">{t('pos.noProducts')}</p>
          ) : (
            products.map((p) => {
              const cat = catOf(p.categoryId);
              const prices = p.variants.map((v) => v.priceFils);
              const min = Math.min(...prices);
              const max = Math.max(...prices);
              const stock = p.variants.reduce((s, v) => s + v.qtyOnHand, 0);
              return (
                <button key={p.productId} type="button" className="pos-card" onClick={() => pickProduct(p)}>
                  <span className="pos-card-icon" style={{ background: cat?.color ?? 'var(--surface-2)' }}>
                    <ClothingGlyph iconKey={cat?.iconKey ?? 'hanger'} size={34} />
                  </span>
                  <span className="pos-card-name">{localName(p, language)}</span>
                  <span className="pos-card-meta">
                    <span className="strong">{min === max ? money(min) : `${money(min)}+`}</span>
                    <span className={stock > 0 ? 'muted' : 'neg'}>{stock > 0 ? t('pos.left', { qty: num(stock) }) : t('pos.outOfStock')}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        {can('sale.quick_button') && quick.length > 0 && (
          <div className="pos-quick">
            <span className="field-label">{t('pos.quick')}</span>
            <div className="pos-quick-row">
              {quick.map((q) => (
                <button key={q.id} type="button" className="quick-btn" style={{ background: q.color }} onClick={() => void addQuick(q)}>
                  {money(q.amountFils)}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <aside className="pos-cart" aria-label={t('pos.cart')}>
        <header className="pos-cart-head">
          <h2>{t('pos.cart')}</h2>
          <div className="row-actions">
            {can('sale.hold') && (
              <button type="button" className="btn btn-sm" onClick={() => setDialog({ kind: 'held' })}>{t('pos.held', { count: num(heldCount) })}</button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void clearCart()} disabled={cart.lines.length === 0}>{t('pos.clear')}</button>
          </div>
        </header>

        <div className="pos-tags">
          <button type="button" className="tag-btn" onClick={() => setDialog({ kind: 'soldBy' })}>
            <Icon name="user" size={16} />
            {t('pos.soldBy')}: <span className="strong">{cart.rep?.name ?? status.session?.userName}</span>
          </button>
          {cart.credit && (
            <span className="tag-btn tag-credit">
              {t('pay.method.credit')}: <span className="mono strong">{cart.credit.code}</span> · {money(cart.credit.balanceFils)}
            </span>
          )}
          {can('sale.attach_customer') && (
            <button type="button" className="tag-btn" onClick={() => setDialog({ kind: 'customer' })}>
              {t('pos.customer')}: <span className="strong">{cart.customer.name || cart.customer.phone || '—'}</span>
            </button>
          )}
        </div>

        <ul className="cart-lines">
          {cart.lines.length === 0 && <li className="cart-empty muted">{t('pos.emptyCart')}</li>}
          {cart.lines.map((l, i) => {
            const p = priced.lines[i];
            const overStock = l.stock !== null && l.variantId !== null && cart.lines.filter((x) => x.variantId === l.variantId).reduce((s, x) => s + x.qty, 0) > l.stock;
            return (
              <li key={l.key} className="cart-line">
                <button type="button" className="cart-line-main" onClick={() => setDialog({ kind: 'line', key: l.key })}>
                  <span className="cart-line-name">{l.quickButtonId ? `${t('pos.quick')} · ${money(l.listPriceFils)}` : localName(l, language)}</span>
                  <span className="muted small">
                    {variantLabel(l)}
                    {l.unitPriceFils !== l.listPriceFils && <span className="badge">{money(l.unitPriceFils)}</span>}
                    {l.discount && <span className="badge badge-accent">−{l.discount.kind === 'pct' ? `${num(l.discount.value / 100)}%` : money(l.discount.value)}</span>}
                  </span>
                  {overStock && <span className="small warn">{t('pos.stockWarning', { qty: num(l.stock!) })}</span>}
                </button>
                <div className="stepper">
                  <button type="button" aria-label="−" onClick={() => void changeQty(l, l.qty - 1)}>−</button>
                  <span>{num(l.qty)}</span>
                  <button type="button" aria-label="+" onClick={() => dispatch({ type: 'update', key: l.key, patch: { qty: l.qty + 1 } })}>+</button>
                </div>
                <span className="cart-line-total num">{money(p.gross - p.lineDiscount)}</span>
              </li>
            );
          })}
        </ul>

        <div className="pos-totals">
          <div className="tot-row"><span>{t('pos.subtotal')}</span><span className="num">{money(priced.subtotal)}</span></div>
          {(can('sale.discount_cart') || priced.cartDiscount > 0) && (
            <button type="button" className="tot-row tot-link" onClick={() => setDialog({ kind: 'cartDiscount' })} disabled={cart.lines.length === 0}>
              <span>{t('pos.cartDiscount')}</span>
              <span className="num">{priced.cartDiscount ? `−${money(priced.cartDiscount)}` : t('common.add')}</span>
            </button>
          )}
          {priced.lineDiscount + priced.cartDiscount > 0 && (
            <div className="tot-row muted"><span>{t('pos.discounts')}</span><span className="num">−{money(priced.lineDiscount + priced.cartDiscount)}</span></div>
          )}
          <div className="tot-total"><span>{t('pos.total')}</span><span className="num">{money(priced.total)}</span></div>
          {priced.tax > 0 && <div className="tot-row muted small"><span>{t('pos.taxIncluded')}</span><span className="num">{money(priced.tax)}</span></div>}
        </div>

        <div className="pos-actions">
          {can('sale.hold') && (
            <button type="button" className="btn btn-lg" disabled={cart.lines.length === 0} onClick={() => setDialog({ kind: 'hold' })}>{t('pos.hold')} <kbd>F8</kbd></button>
          )}
          <button type="button" className="btn btn-primary btn-lg pay-btn" disabled={cart.lines.length === 0} onClick={() => setDialog({ kind: 'pay' })}>
            {t('pos.pay')} {money(priced.total)} <kbd>F9</kbd>
          </button>
        </div>
      </aside>

      {dialog?.kind === 'variant' && (
        <VariantPicker product={dialog.product} onClose={() => setDialog(null)} onPick={(v) => { addVariant(dialog.product, v); setDialog(null); }} />
      )}
      {editing && (
        <LineDialog
          line={editing}
          onClose={() => setDialog(null)}
          onApply={(patch) => void applyLine(editing, patch)}
          onRemove={async () => {
            if (await ensure(['sale.void_line'], `${localName(editing, 'en')} ${variantLabel(editing)} ×${editing.qty}`, true)) {
              dispatch({ type: 'remove', key: editing.key });
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === 'cartDiscount' && (
        <CartDiscountDialog
          current={cart.cartDiscount}
          base={priced.subtotal - priced.lineDiscount}
          onClose={() => setDialog(null)}
          onApply={(d) => void applyCartDiscount(d)}
        />
      )}
      {dialog?.kind === 'customer' && (
        <CustomerDialog
          current={cart.customer}
          onClose={() => setDialog(null)}
          onApply={async (c) => {
            if ((c.name || c.phone) && !(await ensure(['sale.attach_customer']))) return;
            dispatch({ type: 'customer', customer: c });
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'soldBy' && (
        <SoldByDialog onClose={() => setDialog(null)} onPick={(rep) => { dispatch({ type: 'rep', rep }); setDialog(null); }} />
      )}
      {dialog?.kind === 'hold' && (
        <HoldDialog
          onClose={() => setDialog(null)}
          onHold={async (label) => {
            try {
              const list = await run('held.hold', { label, cart });
              setHeldCount(list.length);
              dispatch({ type: 'clear' });
              setDialog(null);
            } catch {
              /* shown as a toast */
            }
          }}
        />
      )}
      {dialog?.kind === 'held' && <HeldDialog onClose={() => setDialog(null)} onResume={resume} />}
      {dialog?.kind === 'pay' && (
        <PayDialog
          total={priced.total}
          methods={settings.enabledMethods}
          credit={cart.credit}
          onClose={() => setDialog(null)}
          onPaid={async (payments) => {
            try {
              const receipt = await run('sale.complete', {
                sale: {
                  lines: cart.lines.map((l) => ({ variantId: l.variantId, quickButtonId: l.quickButtonId, qty: l.qty, unitPriceFils: l.unitPriceFils, discount: l.discount })),
                  cartDiscount: cart.cartDiscount,
                  payments,
                  repId: cart.rep?.id ?? null,
                  customerName: cart.customer.name,
                  customerPhone: cart.customer.phone,
                  note: '',
                },
                tokens: cart.tokens,
              });
              // Store credit stays on the till with whatever is left on it.
              const usedCredit = payments.filter((p) => p.method === 'credit' && p.creditCode === cart.credit?.code).reduce((sum, p) => sum + p.amountFils, 0);
              const left = cart.credit ? cart.credit.balanceFils - usedCredit : 0;
              dispatch({ type: 'clear' });
              if (cart.credit && left > 0) dispatch({ type: 'credit', credit: { ...cart.credit, balanceFils: left } });
              setDialog({ kind: 'receipt', receipt });
              // Print the receipt and open the cash drawer without holding up the next customer.
              const printer = status.settings.printer;
              if (printer.transport !== 'none' || printer.drawerPort) {
                run('print.sale', { saleId: receipt.id, receipt: printer.autoPrint && printer.transport !== 'none' }, { quiet: true }).catch((e: unknown) => {
                  const reason = (e as { shape?: { message?: string } }).shape?.message ?? '';
                  toast(t('rcpt.printFailed', { reason }), 'error');
                });
              }
              run('pos.products', { categoryId, search: query }).then(setProducts, () => undefined);
              return true;
            } catch {
              return false;
            }
          }}
        />
      )}
      {dialog?.kind === 'receipt' && <ReceiptDialog receipt={dialog.receipt} onClose={() => { setDialog(null); searchRef.current?.focus(); }} />}
      {dialog?.kind === 'return' && (
        <ReturnDialog
          initialReceiptNo={dialog.receiptNo}
          canRefund={can('refund.create')}
          canExchange={can('exchange.create')}
          methods={settings.enabledMethods}
          onClose={() => setDialog(null)}
          onExchangeCredit={(credit) => {
            dispatch({ type: 'credit', credit });
            toast(t('ret.creditReady', { amount: money(credit.balanceFils) }), 'success');
          }}
        />
      )}
    </div>
  );
}
