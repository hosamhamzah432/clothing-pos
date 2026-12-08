import { useEffect, useState } from 'react';
import type { ActionKey } from '../../../shared/permissions.ts';
import type { PosProduct } from '../../../shared/api.ts';
import type { Discount, HeldSale } from '../../../shared/sales.ts';
import { priceCart } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { CodePad } from '../../components/CodePad.tsx';
import { localName, variantLabel } from '../inventory/names.ts';
import type { CartLine } from './cart.ts';

type Ensure = (actions: ActionKey[], detail?: string, alwaysRecord?: boolean) => Promise<boolean>;

export function VariantPicker({ product, onPick, onClose }: { product: PosProduct; onPick(v: PosProduct['variants'][number]): void; onClose(): void }) {
  const { t, language, money, num } = useApp();
  return (
    <Modal title={`${localName(product, language)} · ${t('pos.chooseVariant')}`} size="lg" onClose={onClose}>
      <div className="variant-grid">
        {product.variants.map((v) => (
          <button key={v.variantId} type="button" className={v.qtyOnHand > 0 ? 'variant-btn' : 'variant-btn out'} onClick={() => onPick(v)}>
            <span className="variant-label">{variantLabel(v) || '—'}</span>
            <span className="strong">{money(v.priceFils)}</span>
            <span className={v.qtyOnHand > 0 ? 'muted small' : 'neg small'}>{v.qtyOnHand > 0 ? t('pos.left', { qty: num(v.qtyOnHand) }) : t('pos.outOfStock')}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** Percent typed by a person ("12.5") as basis points, or null. */
function pctToBp(text: string): number | null {
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
}

function DiscountEditor({ value, onChange }: { value: Discount | null; onChange(d: Discount | null): void }) {
  const { t } = useApp();
  const [pctText, setPctText] = useState(value?.kind === 'pct' ? String(value.value / 100) : '');
  const kind = value?.kind ?? 'none';
  return (
    <div className="stack-sm">
      <div className="segmented">
        <button type="button" className={kind === 'none' ? 'on' : ''} onClick={() => onChange(null)}>{t('pos.noDiscount')}</button>
        <button type="button" className={kind === 'pct' ? 'on' : ''} onClick={() => onChange({ kind: 'pct', value: pctToBp(pctText) ?? 0 })}>{t('pos.percent')}</button>
        <button type="button" className={kind === 'amount' ? 'on' : ''} onClick={() => onChange({ kind: 'amount', value: 0 })}>{t('pos.amount')}</button>
      </div>
      {kind === 'pct' && (
        <span className="inline-field">
          <input className="input input-num" inputMode="decimal" value={pctText} autoFocus
            onChange={(e) => { setPctText(e.target.value); onChange({ kind: 'pct', value: pctToBp(e.target.value) ?? 0 }); }} />
          <span>%</span>
          {[5, 10, 15, 20].map((p) => (
            <button key={p} type="button" className="btn btn-sm" onClick={() => { setPctText(String(p)); onChange({ kind: 'pct', value: p * 100 }); }}>{p}%</button>
          ))}
        </span>
      )}
      {kind === 'amount' && <MoneyInput value={value?.value ?? null} onChange={(v) => onChange({ kind: 'amount', value: v ?? 0 })} />}
    </div>
  );
}

export function LineDialog({ line, maxDiscountPct, ensure, onApply, onRemove, onClose }: {
  line: CartLine;
  maxDiscountPct: number;
  ensure: Ensure;
  onApply(patch: Partial<CartLine>): void;
  onRemove(): void;
  onClose(): void;
}) {
  const { t, language, money } = useApp();
  const [qty, setQty] = useState(String(line.qty));
  const [price, setPrice] = useState<number | null>(line.unitPriceFils);
  const [discount, setDiscount] = useState<Discount | null>(line.discount);
  const q = Math.max(1, Math.min(9999, Number(qty) || 1));
  const unit = price ?? line.listPriceFils;
  const preview = priceCart([{ unitPriceFils: unit, qty: q, discount }], null);

  const apply = async () => {
    const actions: ActionKey[] = [];
    if (unit !== line.unitPriceFils && unit !== line.listPriceFils) actions.push('sale.price_override');
    const discountChanged = JSON.stringify(discount) !== JSON.stringify(line.discount);
    if (discount && discount.value > 0 && discountChanged) {
      actions.push('sale.discount_line');
      if (preview.maxDiscountPct > maxDiscountPct) actions.push('sale.discount_over_limit');
    }
    const fewer = q < line.qty;
    if (fewer) actions.push('sale.void_line');
    const detail = `${localName(line, 'en')} ${variantLabel(line)}: qty ${line.qty}→${q}, price ${line.unitPriceFils}→${unit}, discount ${JSON.stringify(discount)}`;
    if (actions.length && !(await ensure(actions, detail, fewer))) return;
    onApply({ qty: q, unitPriceFils: unit, discount: discount && discount.value > 0 ? discount : null });
  };

  return (
    <Modal
      title={`${localName(line, language)} ${variantLabel(line)}`}
      size="md"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost foot-start danger-text" onClick={onRemove}>{t('pos.remove')}</button>
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void apply()}>{t('pos.apply')}</button>
        </>
      }
    >
      <div className="grid-2">
        <Field label={t('pos.qty')}>
          <input className="input input-num" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        </Field>
        <Field label={t('pos.price')} hint={t('pos.listPrice', { price: money(line.listPriceFils) })}>
          <MoneyInput value={price} onChange={setPrice} />
        </Field>
      </div>
      <Field label={t('pos.discount')}>
        <DiscountEditor value={discount} onChange={setDiscount} />
      </Field>
      <p className="preview-line">
        <span className="muted">{t('pos.total')}</span>
        <strong className="num">{money(preview.total)}</strong>
      </p>
    </Modal>
  );
}

export function CartDiscountDialog({ current, base, maxDiscountPct, ensure, onApply, onClose }: {
  current: Discount | null;
  base: number;
  maxDiscountPct: number;
  ensure: Ensure;
  onApply(d: Discount | null): void;
  onClose(): void;
}) {
  const { t, money } = useApp();
  const [d, setD] = useState<Discount | null>(current);
  const preview = priceCart([{ unitPriceFils: base, qty: 1, discount: null }], d);
  const apply = async () => {
    if (d && d.value > 0) {
      const actions: ActionKey[] = ['sale.discount_cart'];
      if (preview.maxDiscountPct > maxDiscountPct) actions.push('sale.discount_over_limit');
      if (!(await ensure(actions, `Cart discount ${JSON.stringify(d)}`))) return;
    }
    onApply(d && d.value > 0 ? d : null);
  };
  return (
    <Modal
      title={t('pos.cartDiscount')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void apply()}>{t('pos.apply')}</button></>}
    >
      <DiscountEditor value={d} onChange={setD} />
      <p className="preview-line">
        <span className="muted">{t('pos.total')}</span>
        <strong className="num">{money(preview.total)}</strong>
      </p>
    </Modal>
  );
}

export function CustomerDialog({ current, onApply, onClose }: { current: { name: string; phone: string }; onApply(c: { name: string; phone: string }): void; onClose(): void }) {
  const { t } = useApp();
  const [c, setC] = useState(current);
  return (
    <Modal
      title={t('pos.customer')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => onApply({ name: c.name.trim(), phone: c.phone.trim() })}>{t('pos.apply')}</button></>}
    >
      <Field label={t('pos.name')}><input className="input" value={c.name} maxLength={80} onChange={(e) => setC({ ...c, name: e.target.value })} /></Field>
      <Field label={t('pos.phone')}><input className="input" dir="ltr" inputMode="tel" value={c.phone} maxLength={30} onChange={(e) => setC({ ...c, phone: e.target.value })} /></Field>
    </Modal>
  );
}

export function SoldByDialog({ onPick, onClose }: { onPick(rep: { id: number; name: string }): void; onClose(): void }) {
  const { t, run, errorText } = useApp();
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={t('pos.soldBy')} size="sm" onClose={onClose}>
      <p className="muted">{t('pos.soldByHelp')}</p>
      {error && <p className="form-error">{error}</p>}
      <CodePad
        submitLabel={t('pos.apply')}
        onSubmit={async (code) => {
          try {
            onPick(await run('rep.identify', { code }, { quiet: true }));
          } catch (e) {
            const shape = (e as { shape?: Parameters<typeof errorText>[0] }).shape;
            setError(shape ? errorText(shape) : t('error.invalid_code'));
          }
        }}
      />
    </Modal>
  );
}

export function HoldDialog({ onHold, onClose }: { onHold(label: string): void; onClose(): void }) {
  const { t } = useApp();
  const [label, setLabel] = useState('');
  return (
    <Modal
      title={t('pos.hold')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => onHold(label)}>{t('pos.hold')}</button></>}
    >
      <Field label={`${t('pos.holdLabel')} (${t('common.optional')})`}>
        <input className="input" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onHold(label)} />
      </Field>
    </Modal>
  );
}

export function HeldDialog({ onResume, onClose }: { onResume(id: number): void; onClose(): void }) {
  const { t, run, num, language } = useApp();
  const [list, setList] = useState<HeldSale[] | null>(null);
  useEffect(() => {
    run('held.list', undefined).then(setList, () => setList([]));
  }, [run]);
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  return (
    <Modal title={t('pos.heldTitle')} size="md" onClose={onClose}>
      {!list ? (
        <p className="muted">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <p className="muted">{t('pos.noHeld')}</p>
      ) : (
        <ul className="held-list">
          {list.map((h) => (
            <li key={h.id}>
              <span>
                <span className="strong">{h.label || `#${num(h.id)}`}</span>
                <span className="muted small block">{h.userName} · {num(new Date(h.createdAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }))} · {t('cat.items', { count: num(h.itemCount) })}</span>
              </span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onResume(h.id)}>{t('pos.resume')}</button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
