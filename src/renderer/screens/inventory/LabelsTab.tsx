import { useState } from 'react';
import type { StockRow } from '../../../shared/inventory.ts';
import { barcodeSvg } from '../../../shared/barcodeSvg.ts';
import { formatMoney } from '../../../shared/money.ts';
import type { Language } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import { ItemPicker } from './ItemPicker.tsx';
import { localName, variantLabel } from './names.ts';

export type LabelFormat = 'sheet' | 'roll50' | 'roll40';
type Format = LabelFormat;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const FORMATS: Record<Format, { page: string; label: { w: number; h: number }; grid?: { cols: number; rows: number; padTop: number; padSide: number } }> = {
  sheet: { page: 'A4', label: { w: 70, h: 37 }, grid: { cols: 3, rows: 8, padTop: 0.5, padSide: 0 } },
  roll50: { page: '50mm 30mm', label: { w: 50, h: 30 } },
  roll40: { page: '40mm 25mm', label: { w: 40, h: 25 } },
};

export function buildLabelsHtml(
  items: { row: StockRow; copies: number }[],
  opts: { format: Format; showPrice: boolean; showName: boolean; language: Language; storeName: string; price(fils: number): string },
): string {
  const f = FORMATS[opts.format];
  const small = f.label.h < 30;
  const labels: string[] = [];
  for (const { row, copies } of items) {
    for (let i = 0; i < copies; i++) {
      labels.push(`<div class="l">
        ${opts.showName ? `<div class="n">${esc(localName(row, opts.language))}</div>` : `<div class="n">${esc(opts.storeName)}</div>`}
        <div class="v">${esc(variantLabel(row))}</div>
        <div class="b">${barcodeSvg(row.barcode, { width: '100%', height: '100%' })}</div>
        <div class="row"><span class="c">${esc(row.barcode)}</span>${opts.showPrice ? `<span class="p">${esc(opts.price(row.priceFils))}</span>` : ''}</div>
      </div>`);
    }
  }
  const g = f.grid;
  const pageCss = g
    ? `@page{size:A4;margin:${g.padTop * 10}mm ${g.padSide}mm}
       .sheet{display:grid;grid-template-columns:repeat(${g.cols},${f.label.w}mm);grid-auto-rows:${f.label.h}mm;justify-content:center}`
    : `@page{size:${f.page};margin:0}.sheet{display:block}.l{page-break-after:always}`;
  return `<!doctype html><html dir="${opts.language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><style>
    ${pageCss}
    *{box-sizing:border-box;margin:0}
    body{font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#000}
    .l{width:${f.label.w}mm;height:${f.label.h}mm;padding:${small ? 1.2 : 2}mm ${small ? 2 : 3}mm;display:flex;flex-direction:column;overflow:hidden}
    .n{font-size:${small ? 7 : 8.5}pt;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .v{font-size:${small ? 6.5 : 7.5}pt;min-height:1em}
    .b{flex:1;min-height:0;margin:0.6mm 0;direction:ltr}
    .row{display:flex;justify-content:space-between;align-items:baseline;gap:2mm}
    .c{font-size:${small ? 6 : 7}pt;letter-spacing:.06em;direction:ltr}
    .p{font-size:${small ? 8.5 : 10.5}pt;font-weight:700;white-space:nowrap}
  </style></head><body><div class="sheet">${labels.join('')}</div></body></html>`;
}

export function LabelsTab() {
  const { t, run, status, language, num } = useApp();
  const [items, setItems] = useState<{ row: StockRow; copies: string }[]>([]);
  const [format, setFormat] = useState<Format>('sheet');
  const [showPrice, setShowPrice] = useState(true);
  const [showName, setShowName] = useState(true);
  const [labelLang, setLabelLang] = useState<Language>(language);

  const total = items.reduce((s, i) => s + (Number(i.copies) || 0), 0);

  const print = async () => {
    const storeName = (labelLang === 'ar' ? status.settings.store.nameAr : status.settings.store.name) || status.settings.store.name;
    const html = buildLabelsHtml(
      items.map((i) => ({ row: i.row, copies: Math.min(Number(i.copies) || 0, 500) })),
      { format, showPrice, showName, language: labelLang, storeName, price: (f) => formatMoney(f, status.settings.region.currency, { language: labelLang }) },
    );
    try {
      await run('labels.print', { html });
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <div className="panel panel-wide">
      <header className="panel-head">
        <h2>{t('inv.labels')}</h2>
        <p className="muted measure">{t('lbl.help')}</p>
      </header>
      <div className="grid-3">
        <Field label={t('lbl.format')}>
          <select className="input" value={format} onChange={(e) => setFormat(e.target.value as Format)}>
            <option value="sheet">{t('lbl.sheet')}</option>
            <option value="roll50">{t('lbl.roll50')}</option>
            <option value="roll40">{t('lbl.roll40')}</option>
          </select>
        </Field>
        <Field label={t('lbl.language')}>
          <select className="input" value={labelLang} onChange={(e) => setLabelLang(e.target.value as Language)}>
            <option value="en">{t('common.english')}</option>
            <option value="ar">{t('common.arabic')}</option>
          </select>
        </Field>
        <div className="check-stack">
          <label className="check"><input type="checkbox" checked={showName} onChange={(e) => setShowName(e.target.checked)} /><span>{t('lbl.showName')}</span></label>
          <label className="check"><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /><span>{t('lbl.showPrice')}</span></label>
        </div>
      </div>
      <ItemPicker
        placeholder={t('rcv.scan')}
        onPick={(row) => setItems((list) => (list.some((i) => i.row.variantId === row.variantId) ? list : [...list, { row, copies: String(Math.max(row.qtyOnHand, 1)) }]))}
      />
      {items.length === 0 ? (
        <p className="muted empty">{t('lbl.empty')}</p>
      ) : (
        <table className="table table-edit">
          <thead><tr><th>{t('inv.item')}</th><th>{t('inv.size')} · {t('inv.color')}</th><th>{t('inv.barcode')}</th><th>{t('lbl.copies')}</th><th /></tr></thead>
          <tbody>
            {items.map((i, idx) => (
              <tr key={i.row.variantId}>
                <td className="strong">{localName(i.row, language)}</td>
                <td>{variantLabel(i.row)}</td>
                <td className="mono muted">{i.row.barcode}</td>
                <td>
                  <span className="inline-field">
                    <input className="input input-sm input-num" inputMode="numeric" value={i.copies} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, copies: e.target.value.replace(/\D/g, '').slice(0, 3) } : x)))} aria-label={t('lbl.copies')} />
                    <button type="button" className="link-btn" onClick={() => setItems(items.map((x, j) => (j === idx ? { ...x, copies: String(Math.max(x.row.qtyOnHand, 0)) } : x)))}>{t('lbl.fromStock')} ({num(i.row.qtyOnHand)})</button>
                  </span>
                </td>
                <td className="row-actions-cell"><button type="button" className="icon-btn" aria-label={t('inv.removeRow')} onClick={() => setItems(items.filter((_, j) => j !== idx))}><Icon name="close" size={18} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" disabled={total === 0} onClick={() => void print()}>{t('lbl.print', { count: num(total) })}</button>
      </div>
    </div>
  );
}
