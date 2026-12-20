import { useEffect, useState } from 'react';
import type { Category, StockRow } from '../../../shared/inventory.ts';
import { barcodeSvg } from '../../../shared/barcodeSvg.ts';
import { formatMoney } from '../../../shared/money.ts';
import type { Language } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import { ItemPicker } from './ItemPicker.tsx';
import { localName, variantLabel } from './names.ts';
import { LabelSetupFields, useLabelSetup, type LabelSetup } from './labelSetup.tsx';

type LabelOpts = Omit<Parameters<typeof buildLabelsHtml>[1], 'setup'>;

/**
 * Prints labels. On a label printer roll with a printer chosen, each label is drawn here and sent
 * straight to the printer in its own language (TSPL); A4 sheets go through the Windows printer driver.
 */
export function printLabels(run: ReturnType<typeof useApp>['run'], items: { row: StockRow; copies: number }[], opts: LabelOpts, setup: LabelSetup) {
  const wanted = items.filter((i) => i.copies > 0);
  if (setup.format === 'roll' && setup.printer && setup.method === 'direct') {
    return run('labels.printDirect', {
      printer: setup.printer,
      widthMm: setup.widthMm,
      heightMm: setup.heightMm,
      gapMm: setup.gapMm,
      flip: setup.flip,
      labels: wanted.map((i) => ({ html: buildLabelsHtml([{ row: i.row, copies: 1 }], { ...opts, setup }), copies: i.copies })),
    });
  }
  return run('labels.print', {
    html: buildLabelsHtml(wanted, { ...opts, setup }),
    printer: setup.printer || null,
    pageMm: setup.format === 'sheet' ? null : { w: setup.widthMm, h: setup.heightMm },
  });
}

export type { LabelFormat } from './labelSetup.tsx';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The A4 sticker sheet: 3 × 8 labels of 70 × 37 mm. */
const SHEET = { w: 70, h: 37, cols: 3, padTop: 0.5 };

export function buildLabelsHtml(
  items: { row: StockRow; copies: number }[],
  opts: { setup: Pick<LabelSetup, 'format' | 'widthMm' | 'heightMm'>; showPrice: boolean; showName: boolean; language: Language; storeName: string; price(fils: number): string },
): string {
  const sheet = opts.setup.format === 'sheet';
  const f = { label: sheet ? { w: SHEET.w, h: SHEET.h } : { w: opts.setup.widthMm, h: opts.setup.heightMm } };
  const small = f.label.h < 30 || f.label.w < 40;
  const tiny = f.label.h < 22;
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
  const pageCss = sheet
    ? `@page{size:A4;margin:${SHEET.padTop * 10}mm 0}
       .sheet{display:grid;grid-template-columns:repeat(${SHEET.cols},${f.label.w}mm);grid-auto-rows:${f.label.h}mm;justify-content:center}`
    : `@page{size:${f.label.w}mm ${f.label.h}mm;margin:0}html,body{width:${f.label.w}mm}.sheet{display:block}.l{page-break-after:always;break-after:page}.l:last-child{page-break-after:auto;break-after:auto}`;
  return `<!doctype html><html dir="${opts.language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><style>
    ${pageCss}
    *{box-sizing:border-box;margin:0}
    body{font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#000}
    .l{width:${f.label.w}mm;height:${f.label.h}mm;padding:${small ? 1.2 : 2}mm ${small ? 2 : 3}mm;display:flex;flex-direction:column;overflow:hidden}
    .n{font-size:${small ? 7 : 8.5}pt;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .v{font-size:${small ? 6.5 : 7.5}pt;min-height:1em${tiny ? ';display:none' : ''}}
    .b{flex:1;min-height:0;margin:0.6mm 0;direction:ltr}
    .row{display:flex;justify-content:space-between;align-items:baseline;gap:2mm}
    .c{font-size:${small ? 6 : 7}pt;letter-spacing:.06em;direction:ltr}
    .p{font-size:${small ? 8.5 : 10.5}pt;font-weight:700;white-space:nowrap}
  </style></head><body><div class="sheet">${labels.join('')}</div></body></html>`;
}

/** Labels waiting to be printed, handed over from another tab (a delivery, items brought in from storage). */
export type LabelRequest = { row: StockRow; copies: number }[];

export function LabelsTab({ initial }: { initial?: LabelRequest | null }) {
  const { t, run, status, language, num, toast } = useApp();
  const [items, setItems] = useState<{ row: StockRow; copies: string }[]>(() => (initial ?? []).map((i) => ({ row: i.row, copies: String(i.copies) })));
  const [browsing, setBrowsing] = useState(false);
  const add = (rows: StockRow[], copies?: (r: StockRow) => number) =>
    setItems((list) => {
      const have = new Set(list.map((i) => i.row.variantId));
      return [...list, ...rows.filter((r) => !have.has(r.variantId)).map((row) => ({ row, copies: String(copies ? copies(row) : Math.max(row.qtyOnHand, 1)) }))];
    });
  const label = useLabelSetup();
  const [showPrice, setShowPrice] = useState(true);
  const [showName, setShowName] = useState(true);
  const [labelLang, setLabelLang] = useState<Language>(language);

  const total = items.reduce((s, i) => s + (Number(i.copies) || 0), 0);

  const print = async () => {
    const storeName = (labelLang === 'ar' ? status.settings.store.nameAr : status.settings.store.name) || status.settings.store.name;
    try {
      await printLabels(
        run,
        items.map((i) => ({ row: i.row, copies: Math.min(Number(i.copies) || 0, 500) })),
        { showPrice, showName, language: labelLang, storeName, price: (f) => formatMoney(f, status.settings.region.currency, { language: labelLang }) },
        label.setup,
      );
      toast(t('lbl.sent'), 'success');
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
        <LabelSetupFields {...label} />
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
      <div className="picker-row">
        <ItemPicker placeholder={t('rcv.scan')} onPick={(row) => add([row])} />
        <button type="button" className="btn" onClick={() => setBrowsing(true)}><Icon name="search" size={18} />{t('lbl.browse')}</button>
        {items.length > 0 && <button type="button" className="btn btn-ghost" onClick={() => setItems([])}>{t('lbl.clearAll')}</button>}
      </div>
      {browsing && <BrowseItems onAdd={(rows) => { add(rows); setBrowsing(false); }} onClose={() => setBrowsing(false)} />}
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
        <button type="button" className="btn btn-primary" disabled={total === 0 || !label.sizeOk} onClick={() => void print()}>{t('lbl.print', { count: num(total) })}</button>
      </div>
    </div>
  );
}

/** Browse every item by category and search, tick any number of sizes/colors, and add them at once. */
function BrowseItems({ onAdd, onClose }: { onAdd(rows: StockRow[]): void; onClose(): void }) {
  const { t, run, language, num, money } = useApp();
  const [cats, setCats] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<StockRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [ticked, setTicked] = useState<Map<number, StockRow>>(new Map());

  useEffect(() => {
    run('inv.categories', {}, { quiet: true }).then(setCats, () => setCats([]));
  }, [run]);
  useEffect(() => {
    const id = window.setTimeout(() => {
      run('inv.stock', { categoryId, search: search.trim(), limit: 500 }, { quiet: true }).then((r) => { setRows(r.rows); setTotal(r.total); }, () => setRows([]));
    }, 200);
    return () => window.clearTimeout(id);
  }, [run, categoryId, search]);

  const toggle = (r: StockRow) =>
    setTicked((m) => {
      const n = new Map(m);
      if (n.has(r.variantId)) n.delete(r.variantId);
      else n.set(r.variantId, r);
      return n;
    });
  const allTicked = !!rows?.length && rows.every((r) => ticked.has(r.variantId));
  const tickAll = () =>
    setTicked((m) => {
      const n = new Map(m);
      for (const r of rows ?? []) {
        if (allTicked) n.delete(r.variantId);
        else n.set(r.variantId, r);
      }
      return n;
    });
  const catName = (c: Category) => (language === 'ar' ? c.nameAr || c.nameEn : c.nameEn || c.nameAr);

  return (
    <div className="browse">
      <div className="browse-head">
        <select className="input" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)} aria-label={t('inv.category')}>
          <option value="">{t('lbl.allCategories')}</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.parentId ? '— ' : ''}{catName(c)}</option>)}
        </select>
        <input className="input" type="search" value={search} placeholder={t('inv.search')} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!rows ? (
        <p className="muted">{t('common.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="muted empty">{t('inv.noItems')}</p>
      ) : (
        <div className="browse-list">
          <table className="table table-compact">
            <thead>
              <tr>
                <th className="tick"><input type="checkbox" checked={allTicked} onChange={tickAll} aria-label={t('lbl.tickAll')} /></th>
                <th>{t('inv.item')}</th><th>{t('inv.size')} · {t('inv.color')}</th><th>{t('inv.barcode')}</th><th className="num">{t('inv.price')}</th><th className="num">{t('inv.qty')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.variantId} className={ticked.has(r.variantId) ? 'row-on' : ''} onClick={() => toggle(r)}>
                  <td className="tick"><input type="checkbox" checked={ticked.has(r.variantId)} onChange={() => toggle(r)} onClick={(e) => e.stopPropagation()} aria-label={localName(r, language)} /></td>
                  <td className="strong">{localName(r, language)}</td>
                  <td>{variantLabel(r) || '—'}</td>
                  <td className="mono muted">{r.barcode}</td>
                  <td className="num">{money(r.priceFils)}</td>
                  <td className="num">{num(r.qtyOnHand)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > rows.length && <p className="muted small">{t('lbl.more', { n: num(total - rows.length) })}</p>}
        </div>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={ticked.size === 0} onClick={() => onAdd([...ticked.values()])}>{t('lbl.addTicked', { n: num(ticked.size) })}</button>
      </div>
    </div>
  );
}
