import { useMemo, useState } from 'react';
import type { StockRow } from '../../../shared/inventory.ts';
import { barcodeSvg, code128Modules, ean13Modules } from '../../../shared/barcodeSvg.ts';
import { formatMoney } from '../../../shared/money.ts';
import type { Language } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { buildLabelsHtml, printLabels } from './LabelsTab.tsx';
import { LabelSetupFields, useLabelSetup } from './labelSetup.tsx';

interface Entry {
  code: string;
  copies: string;
}

/** Turns free label text into the item-shaped row the label printer expects. */
function labelRow(code: string, title: string, subtitle: string, priceFils: number | null): StockRow {
  return {
    variantId: 0, productId: 0, categoryId: 0, nameEn: title, nameAr: title, type: '', brand: '',
    size: subtitle, color: '', barcode: code, costFils: null, priceFils: priceFils ?? 0,
    qtyOnHand: 0, qtyOutside: 0, reorderLevel: 0, isActive: true,
  };
}

function isPrintable(code: string): boolean {
  return Boolean(ean13Modules(code) ?? code128Modules(code));
}

export function GeneratorTab({ canGenerate }: { canGenerate: boolean }) {
  const { t, run, status, language, num, toast } = useApp();
  const [mode, setMode] = useState<'new' | 'own'>(canGenerate ? 'new' : 'own');
  const [howMany, setHowMany] = useState('1');
  const [own, setOwn] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [price, setPrice] = useState<number | null>(null);
  const [copies, setCopies] = useState('1');
  const [entries, setEntries] = useState<Entry[]>([]);
  const label = useLabelSetup();
  const [labelLang, setLabelLang] = useState<Language>(language);
  const [error, setError] = useState<string | null>(null);

  const total = entries.reduce((s, e) => s + (Number(e.copies) || 0), 0);
  const previewCode = entries[0]?.code ?? (mode === 'own' && isPrintable(own.trim()) ? own.trim() : '2000000000015');
  const previewSvg = useMemo(() => barcodeSvg(previewCode, { width: '100%', height: '100%' }), [previewCode]);
  const showPrice = price !== null && price > 0;

  const add = async () => {
    setError(null);
    if (mode === 'new') {
      const n = Math.min(Math.max(Number(howMany) || 0, 1), 100);
      try {
        const codes = await run('inv.generateBarcodes', { count: n });
        setEntries((list) => [...list, ...codes.map((code) => ({ code, copies }))]);
      } catch {
        /* shown as a toast */
      }
    } else {
      const code = own.trim();
      if (!/^[\x21-\x7E]{3,48}$/.test(code) || !isPrintable(code)) return setError(t('gen.invalidOwn'));
      setEntries((list) => (list.some((e) => e.code === code) ? list : [...list, { code, copies }]));
      setOwn('');
    }
  };

  const print = async () => {
    const storeName = (labelLang === 'ar' ? status.settings.store.nameAr : status.settings.store.name) || status.settings.store.name;
    const html = buildLabelsHtml(
      entries.map((e) => ({ row: labelRow(e.code, title, subtitle, price), copies: Math.min(Number(e.copies) || 0, 500) })),
      {
        setup: label.setup,
        showPrice,
        showName: Boolean(title.trim()),
        language: labelLang,
        storeName,
        price: (f) => formatMoney(f, status.settings.region.currency, { language: labelLang }),
      },
    );
    try {
      await printLabels(run, html, label.setup);
      toast(t('lbl.sent'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast(t('gen.copied'), 'success');
    } catch {
      /* clipboard not available */
    }
  };

  return (
    <div className="generator">
      <div className="panel">
        <header className="panel-head">
          <h2>{t('inv.generator')}</h2>
          <p className="muted measure">{t('gen.help')}</p>
        </header>

        <Field label={t('gen.mode')}>
          <div className="segmented">
            {canGenerate && <button type="button" className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>{t('gen.modeNew')}</button>}
            <button type="button" className={mode === 'own' ? 'on' : ''} onClick={() => setMode('own')}>{t('gen.modeOwn')}</button>
          </div>
        </Field>

        <form className="gen-row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          {mode === 'new' ? (
            <Field label={t('gen.howMany')}>
              <input className="input input-num" inputMode="numeric" value={howMany} onChange={(e) => setHowMany(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            </Field>
          ) : (
            <Field label={t('gen.ownCode')} hint={t('gen.ownHint')} error={error}>
              <input className="input mono" dir="ltr" value={own} maxLength={48} onChange={(e) => setOwn(e.target.value)} autoFocus />
            </Field>
          )}
          <Field label={t('gen.copies')}>
            <input className="input input-num" inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </Field>
          <button type="submit" className="btn btn-primary gen-submit">
            <Icon name="plus" size={18} />
            {mode === 'new' ? t('gen.generate') : t('gen.add')}
          </button>
        </form>

        <h3 className="sub-heading">{t('gen.labelText')}</h3>
        <div className="grid-3">
          <Field label={`${t('gen.title')} (${t('common.optional')})`}>
            <input className="input" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={`${t('gen.subtitle')} (${t('common.optional')})`}>
            <input className="input" value={subtitle} maxLength={40} onChange={(e) => setSubtitle(e.target.value)} />
          </Field>
          <Field label={`${t('gen.price')} (${t('common.optional')})`}>
            <MoneyInput value={price} onChange={setPrice} />
          </Field>
          <LabelSetupFields {...label} />
          <Field label={t('lbl.language')}>
            <select className="input" value={labelLang} onChange={(e) => setLabelLang(e.target.value as Language)}>
              <option value="en">{t('common.english')}</option>
              <option value="ar">{t('common.arabic')}</option>
            </select>
          </Field>
        </div>
      </div>

      <aside className="panel gen-side">
        <h3 className="sub-heading">{t('gen.preview')}</h3>
        <div
          className="label-preview"
          dir={labelLang === 'ar' ? 'rtl' : 'ltr'}
          style={label.setup.format === 'sheet'
            ? { width: 280, height: 148, padding: '8px 12px' }
            : { width: Math.round(label.setup.widthMm * 5), height: Math.round(label.setup.heightMm * 5), padding: '7px 11px', maxWidth: '100%' }}
        >
          <div className="lp-name">{title || (labelLang === 'ar' ? status.settings.store.nameAr || status.settings.store.name : status.settings.store.name)}</div>
          <div className="lp-sub">{subtitle}</div>
          <div className="lp-bars" dangerouslySetInnerHTML={{ __html: previewSvg }} />
          <div className="lp-row">
            <span className="lp-code">{previewCode}</span>
            {showPrice && <span className="lp-price">{formatMoney(price!, status.settings.region.currency, { language: labelLang })}</span>}
          </div>
        </div>

        <div className="gen-list-head">
          <h3 className="sub-heading">{t('gen.codes')}</h3>
          {entries.length > 0 && <button type="button" className="link-btn" onClick={() => setEntries([])}>{t('gen.clear')}</button>}
        </div>
        {entries.length === 0 ? (
          <p className="muted">{t('gen.empty')}</p>
        ) : (
          <ul className="gen-list">
            {entries.map((e, i) => (
              <li key={e.code}>
                <span className="mono">{e.code}</span>
                <button type="button" className="link-btn" onClick={() => void copy(e.code)}>{t('gen.copy')}</button>
                <input className="input input-sm input-num" inputMode="numeric" value={e.copies} aria-label={t('lbl.copies')}
                  onChange={(ev) => setEntries(entries.map((x, j) => (j === i ? { ...x, copies: ev.target.value.replace(/\D/g, '').slice(0, 3) } : x)))} />
                <button type="button" className="icon-btn" aria-label={t('inv.removeRow')} onClick={() => setEntries(entries.filter((_, j) => j !== i))}><Icon name="close" size={16} /></button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="btn btn-primary btn-block" disabled={total === 0 || !label.sizeOk} onClick={() => void print()}>
          {t('gen.print', { count: num(total) })}
        </button>
      </aside>
    </div>
  );
}
