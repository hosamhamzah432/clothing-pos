import { useEffect, useState } from 'react';
import type { Category } from '../../../shared/inventory.ts';
import type { PaymentMethod, QuickButton } from '../../../shared/sales.ts';
import { PAYMENT_METHODS } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Icon } from '../../components/Icon.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { localName } from '../inventory/names.ts';

const COLORS = ['#23408E', '#2F6E6A', '#4E5D23', '#875A1C', '#8A2E4F', '#6A3D9A', '#C8363D', '#1F2A4D'];

export function SalesTab() {
  const { t, status, setStatus, run, toast, language, money } = useApp();
  const s = status.settings.sales;
  const [returnDays, setReturnDays] = useState(String(s.returnDays));
  const [maxDiscount, setMaxDiscount] = useState(String(s.maxDiscountPct));
  const [tax, setTax] = useState(String(s.taxRateBp / 100));
  const [methods, setMethods] = useState<PaymentMethod[]>(s.enabledMethods);
  const [negative, setNegative] = useState(s.allowNegativeStock);
  const [tolerance, setTolerance] = useState<number | null>(s.cashToleranceFils ?? 1000);
  const [buttons, setButtons] = useState<QuickButton[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  useEffect(() => {
    run('qb.list', undefined).then(setButtons, () => setButtons([]));
    run('inv.categories', {}).then(setCategories, () => setCategories([]));
  }, [run]);

  const save = async () => {
    try {
      const settings = await run('settings.update', {
        key: 'sales',
        value: {
          returnDays: Number(returnDays),
          maxDiscountPct: Number(maxDiscount.replace(',', '.')),
          taxRateBp: Math.round(Number(tax.replace(',', '.')) * 100),
          enabledMethods: methods,
          allowNegativeStock: negative,
          // An empty field keeps the amount already set.
          cashToleranceFils: tolerance ?? s.cashToleranceFils ?? 1000,
        },
      });
      setStatus({ ...status, settings });
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const saveButton = async (b: Omit<QuickButton, 'id'> & { id: number | null }) => {
    try {
      setButtons(await run('qb.save', b));
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <div className="stack">
      <form className="panel" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <header className="panel-head"><h2>{t('set.sales')}</h2><p className="muted">{t('set.salesHelp')}</p></header>
        <div className="grid-3">
          <Field label={t('set.returnDays')}><input className="input input-num" inputMode="numeric" value={returnDays} onChange={(e) => setReturnDays(e.target.value.replace(/\D/g, '').slice(0, 3))} /></Field>
          <Field label={t('set.maxDiscount')} hint={t('set.maxDiscountHelp')}><input className="input input-num" inputMode="decimal" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} /></Field>
          <Field label={t('set.taxRate')} hint={t('set.taxHelp')}><input className="input input-num" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} /></Field>
          <Field label={t('set.cashTolerance')} hint={t('set.cashToleranceHelp')}><MoneyInput value={tolerance} onChange={setTolerance} className="input input-num" ariaLabel={t('set.cashTolerance')} /></Field>
        </div>
        <Field label={t('set.methods')}>
          <div className="check-row">
            {PAYMENT_METHODS.map((m) => (
              <label key={m} className="check">
                <input type="checkbox" checked={methods.includes(m)} disabled={m === 'cash'}
                  onChange={(e) => setMethods(e.target.checked ? [...methods, m] : methods.filter((x) => x !== m))} />
                <span>{t(`pay.method.${m}` as MessageKey)}</span>
              </label>
            ))}
          </div>
        </Field>
        <label className="check"><input type="checkbox" checked={negative} onChange={(e) => setNegative(e.target.checked)} /><span>{t('set.negativeStock')}</span></label>
        <div className="form-actions"><button type="submit" className="btn btn-primary">{t('common.save')}</button></div>
      </form>

      <div className="panel panel-wide">
        <header className="panel-head panel-head-row">
          <div><h2>{t('set.quickButtons')}</h2><p className="muted">{t('set.quickHelp')}</p></div>
          <button type="button" className="btn" onClick={() => void saveButton({ id: null, labelEn: '1', labelAr: '1', amountFils: 1000, categoryId: null, color: COLORS[0], sortOrder: buttons.length + 1, isActive: true })}>
            <Icon name="plus" size={18} />{t('set.addButton')}
          </button>
        </header>
        <table className="table table-edit">
          <thead><tr><th>{t('pay.amount')}</th><th>{t('set.label')}</th><th>{t('set.labelAr')}</th><th>{t('inv.category')}</th><th>{t('cat.color')}</th><th>{t('cat.order')}</th><th>{t('inv.active')}</th></tr></thead>
          <tbody>
            {buttons.map((b) => (
              <QuickButtonRow key={b.id} b={b} categories={categories} language={language} money={money} onSave={saveButton} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function QuickButtonRow({ b, categories, language, money, onSave }: {
  b: QuickButton;
  categories: Category[];
  language: 'en' | 'ar';
  money(f: number): string;
  onSave(b: QuickButton): void;
}) {
  const { t } = useApp();
  const [d, setD] = useState(b);
  const commit = (next: QuickButton) => {
    setD(next);
    if (JSON.stringify(next) !== JSON.stringify(b)) onSave(next);
  };
  return (
    <tr className={d.isActive ? '' : 'row-dim'}>
      <td><MoneyInput value={d.amountFils} onChange={(v) => setD({ ...d, amountFils: v ?? 0 })} className="input input-sm w-money" ariaLabel={money(d.amountFils)} /></td>
      <td><input className="input input-sm w-color" value={d.labelEn} onChange={(e) => setD({ ...d, labelEn: e.target.value })} onBlur={() => commit(d)} aria-label={t('set.label')} /></td>
      <td><input className="input input-sm w-color" dir="rtl" value={d.labelAr} onChange={(e) => setD({ ...d, labelAr: e.target.value })} onBlur={() => commit(d)} aria-label={t('set.labelAr')} /></td>
      <td>
        <select className="input input-sm" value={d.categoryId ?? ''} onChange={(e) => commit({ ...d, categoryId: e.target.value ? Number(e.target.value) : null })}>
          <option value="">{t('set.noCategory')}</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{localName(c, language)}</option>)}
        </select>
      </td>
      <td>
        <div className="swatches">
          {COLORS.map((c) => <button key={c} type="button" className={d.color === c ? 'swatch-btn sm on' : 'swatch-btn sm'} style={{ background: c }} aria-label={c} onClick={() => commit({ ...d, color: c })} />)}
        </div>
      </td>
      <td><input className="input input-sm input-num" inputMode="numeric" value={d.sortOrder} onChange={(e) => setD({ ...d, sortOrder: Number(e.target.value.replace(/\D/g, '')) || 0 })} onBlur={() => commit(d)} /></td>
      <td>
        <span className="inline-field">
          <input type="checkbox" checked={d.isActive} onChange={(e) => commit({ ...d, isActive: e.target.checked })} aria-label={t('inv.active')} />
          {d.amountFils !== b.amountFils && <button type="button" className="btn btn-sm btn-primary" onClick={() => commit(d)}>{t('common.save')}</button>}
        </span>
      </td>
    </tr>
  );
}
