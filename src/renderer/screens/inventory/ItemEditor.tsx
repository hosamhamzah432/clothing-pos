import { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, ProductInput, SizePreset, Supplier } from '../../../shared/inventory.ts';
import { COMMON_COLORS } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Icon } from '../../components/Icon.tsx';
import { localName } from './names.ts';

interface Row {
  key: string;
  id: number | null;
  size: string;
  color: string;
  barcode: string;
  costFils: number | null;
  priceFils: number | null;
  reorderLevel: string;
  openingQty: string;
  qtyOnHand: number;
  isActive: boolean;
}

let rowSeq = 0;
const newRow = (size: string, color: string, price: number | null, cost: number | null): Row => ({
  key: `n${++rowSeq}`, id: null, size, color, barcode: '', costFils: cost, priceFils: price, reorderLevel: '2', openingQty: '', qtyOnHand: 0, isActive: true,
});

export function ItemEditor({ productId, categories, canArchive, onClose, onSaved }: {
  productId: number | null;
  categories: Category[];
  canArchive: boolean;
  onClose(): void;
  onSaved(): void;
}) {
  const { t, run, language, toast, num } = useApp();
  const [loaded, setLoaded] = useState(productId === null);
  const [canSeeCost, setCanSeeCost] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [info, setInfo] = useState({ categoryId: categories[0]?.id ?? 0, nameEn: '', nameAr: '', type: '', brand: '', supplierId: null as number | null, notes: '' });
  const [rows, setRows] = useState<Row[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [presets, setPresets] = useState<SizePreset[]>([]);
  const [presetId, setPresetId] = useState('letters');
  const [pickedSizes, setPickedSizes] = useState<string[]>([]);
  const [colorsText, setColorsText] = useState('');
  const [bulkPrice, setBulkPrice] = useState<number | null>(null);
  const [bulkCost, setBulkCost] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const rowsRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    run('inv.suppliers', undefined).then(setSuppliers, () => setSuppliers([]));
    run('inv.sizePresets', undefined).then(setPresets, () => setPresets([]));
    if (productId !== null) {
      run('inv.product', { id: productId }).then(({ product, canSeeCost: c }) => {
        setCanSeeCost(c);
        setIsActive(product.isActive);
        setInfo({ categoryId: product.categoryId, nameEn: product.nameEn, nameAr: product.nameAr, type: product.type, brand: product.brand, supplierId: product.supplierId, notes: product.notes });
        setRows(product.variants.map((v) => ({
          key: `v${v.id}`, id: v.id, size: v.size, color: v.color, barcode: v.barcode, costFils: v.costFils, priceFils: v.priceFils,
          reorderLevel: String(v.reorderLevel), openingQty: '', qtyOnHand: v.qtyOnHand, isActive: v.isActive,
        })));
        setLoaded(true);
      }, () => closeRef.current());
    } else {
      run('inv.stock', { limit: 1 }).then((r) => setCanSeeCost(r.canSeeCost), () => undefined);
    }
  }, [run, productId]);

  const preset = presets.find((p) => p.id === presetId);
  const colors = useMemo(() => colorsText.split(/[,،]/).map((c) => c.trim()).filter(Boolean), [colorsText]);
  const combos = pickedSizes.length * Math.max(colors.length, 1) || (colors.length ? colors.length : 0);

  const addCombos = () => {
    const sizes = pickedSizes.length ? pickedSizes : [''];
    const cs = colors.length ? colors : [''];
    const existing = new Set(rows.map((r) => `${r.size.toLowerCase()}|${r.color.toLowerCase()}`));
    const add: Row[] = [];
    for (const c of cs) for (const s of sizes) {
      if (!existing.has(`${s.toLowerCase()}|${c.toLowerCase()}`)) add.push(newRow(s, c, bulkPrice, bulkCost));
    }
    setRows([...rows, ...add]);
    setPickedSizes([]);
    setColorsText('');
    // Bring the new rows into view so prices can be filled in straight away.
    window.setTimeout(() => rowsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };

  const generate = async (keys: string[]) => {
    if (keys.length === 0) return;
    try {
      const codes = await run('inv.generateBarcodes', { count: keys.length });
      setRows((rs) => rs.map((r) => (keys.includes(r.key) ? { ...r, barcode: codes[keys.indexOf(r.key)] } : r)));
    } catch {
      /* shown as a toast */
    }
  };
  const missing = rows.filter((r) => !r.barcode).map((r) => r.key);

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const save = async () => {
    setBusy(true);
    const product: ProductInput = {
      ...info,
      variants: rows.map((r) => ({
        id: r.id, size: r.size, color: r.color, barcode: r.barcode, costFils: r.costFils ?? 0, priceFils: r.priceFils ?? 0,
        reorderLevel: Number(r.reorderLevel) || 0, openingQty: r.id ? undefined : Number(r.openingQty) || 0, isActive: r.isActive,
      })),
    };
    try {
      await run('inv.saveProduct', { id: productId, product });
      toast(t('inv.itemSaved'), 'success');
      onSaved();
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (productId === null) return;
    if (isActive && !window.confirm(t('inv.archiveConfirm', { name: localName(info, language) }))) return;
    try {
      await run('inv.setProductActive', { id: productId, active: !isActive });
      onSaved();
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <Modal
      title={productId === null ? t('inv.addItem') : t('inv.editItem')}
      size="xl"
      onClose={onClose}
      footer={
        <>
          {productId !== null && canArchive && (
            <button type="button" className="btn btn-ghost foot-start" onClick={() => void archive()}>
              {isActive ? t('inv.archive') : t('inv.restore')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={busy || !loaded || !(info.nameEn.trim() || info.nameAr.trim()) || (productId !== null && rows.length === 0)} onClick={() => void save()}>{t('inv.saveItem')}</button>
        </>
      }
    >
      {!loaded ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <>
          <div className="grid-3">
            <Field label={t('inv.nameEn')} hint={t('inv.nameOnlyHint')}><input className="input" dir="ltr" value={info.nameEn} onChange={(e) => setInfo({ ...info, nameEn: e.target.value })} autoFocus /></Field>
            <Field label={t('inv.nameAr')}><input className="input" dir="rtl" value={info.nameAr} onChange={(e) => setInfo({ ...info, nameAr: e.target.value })} /></Field>
            <Field label={`${t('inv.category')} (${t('common.optional')})`}>
              <select className="input" value={info.categoryId} onChange={(e) => setInfo({ ...info, categoryId: Number(e.target.value) })}>
                <option value={0}>{t('inv.generalCategory')}</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.parentId ? '— ' : ''}{localName(c, language)}</option>)}
              </select>
            </Field>
            <Field label={t('inv.type')}>
              <input className="input" list="item-types" value={info.type} onChange={(e) => setInfo({ ...info, type: e.target.value })} />
              <datalist id="item-types">
                {(['inv.typeMen', 'inv.typeWomen', 'inv.typeKids', 'inv.typeUnisex'] as const).map((k) => <option key={k} value={t(k)} />)}
              </datalist>
            </Field>
            <Field label={`${t('inv.brand')} (${t('common.optional')})`}><input className="input" value={info.brand} onChange={(e) => setInfo({ ...info, brand: e.target.value })} /></Field>
            <Field label={t('inv.supplier')}>
              <select className="input" value={info.supplierId ?? ''} onChange={(e) => setInfo({ ...info, supplierId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t('inv.noSupplier')}</option>
                {suppliers.filter((s) => s.isActive || s.id === info.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          </div>

          <section className="variant-builder">
            <div>
              <h3 className="sub-heading">{t('inv.sizesColors')}</h3>
              <p className="field-hint">{t('inv.sizesHelp')}</p>
            </div>
            <div className="builder-grid">
              <Field label={t('inv.sizeList')}>
                <select className="input" value={presetId} onChange={(e) => { setPresetId(e.target.value); setPickedSizes([]); }}>
                  {presets.map((p) => <option key={p.id} value={p.id}>{language === 'ar' ? p.nameAr : p.nameEn}</option>)}
                </select>
              </Field>
              <Field label={t('inv.colors')} hint={t('inv.colorsHint')}>
                <input className="input" value={colorsText} onChange={(e) => setColorsText(e.target.value)} />
              </Field>
            </div>
            {preset && (
              <div className="size-picker" role="group" aria-label={t('inv.pickSizes')}>
                {preset.values.map((s) => {
                  const on = pickedSizes.includes(s);
                  return (
                    <button key={s} type="button" className={on ? 'size-chip on' : 'size-chip'} aria-pressed={on} onClick={() => setPickedSizes(on ? pickedSizes.filter((x) => x !== s) : [...pickedSizes, s])}>
                      {s}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="color-picker">
              {COMMON_COLORS.map((c) => {
                const name = language === 'ar' ? c.ar : c.en;
                const on = colors.includes(name);
                return (
                  <button key={c.en} type="button" className={on ? 'color-chip on' : 'color-chip'} aria-pressed={on}
                    onClick={() => setColorsText(on ? colors.filter((x) => x !== name).join(', ') : [...colors, name].join(', '))}>
                    <span className="swatch" style={{ background: c.hex }} />
                    {name}
                  </button>
                );
              })}
            </div>
            <div className="builder-actions">
              <span className="inline-field">
                <span className="field-label">{t('inv.setAllPrice')}</span>
                <MoneyInput value={bulkPrice} onChange={setBulkPrice} className="input input-sm" ariaLabel={t('inv.setAllPrice')} />
              </span>
              {canSeeCost && (
                <span className="inline-field">
                  <span className="field-label">{t('inv.setAllCost')}</span>
                  <MoneyInput value={bulkCost} onChange={setBulkCost} className="input input-sm" ariaLabel={t('inv.setAllCost')} />
                </span>
              )}
              <button type="button" className="btn btn-sm" disabled={bulkPrice === null && bulkCost === null}
                onClick={() => setRows(rows.map((r) => ({ ...r, priceFils: bulkPrice ?? r.priceFils, costFils: bulkCost ?? r.costFils })))}>
                {t('inv.apply')}
              </button>
              <span className="toolbar-spacer" />
              {missing.length > 0 && <button type="button" className="btn btn-sm" onClick={() => void generate(missing)}>{t('inv.generateMissing', { count: missing.length })}</button>}
              <button type="button" className="btn btn-sm" onClick={() => setRows([...rows, newRow('', '', bulkPrice, bulkCost)])}>{t('inv.addRow')}</button>
              <button type="button" className="btn btn-primary btn-sm" disabled={combos === 0} onClick={addCombos}>
                <Icon name="plus" size={16} />
                {t('inv.addCombos', { count: combos })}
              </button>
            </div>
          </section>

          {rows.length > 0 && (
            <div className="table-scroll" ref={rowsRef}>
              <table className="table table-edit">
                <thead>
                  <tr>
                    <th>{t('inv.size')}</th>
                    <th>{t('inv.color')}</th>
                    <th>{t('inv.barcode')}</th>
                    <th>{t('inv.price')}</th>
                    {canSeeCost && <th>{t('inv.cost')}</th>}
                    <th>{t('inv.reorder')}</th>
                    <th>{productId === null ? t('inv.opening') : t('inv.qty')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={r.isActive ? '' : 'row-dim'}>
                      <td><input className="input input-sm w-size" value={r.size} onChange={(e) => update(r.key, { size: e.target.value })} aria-label={t('inv.size')} /></td>
                      <td><input className="input input-sm w-color" value={r.color} onChange={(e) => update(r.key, { color: e.target.value })} aria-label={t('inv.color')} /></td>
                      <td>
                        <span className="barcode-cell">
                          <input className="input input-sm mono w-barcode" dir="ltr" value={r.barcode} placeholder={t('inv.autoBarcode')} onChange={(e) => update(r.key, { barcode: e.target.value.trim() })} aria-label={t('inv.barcode')} />
                          {!r.barcode && <button type="button" className="link-btn" onClick={() => void generate([r.key])}>{t('inv.generate')}</button>}
                        </span>
                      </td>
                      <td><MoneyInput value={r.priceFils} onChange={(v) => update(r.key, { priceFils: v })} className="input input-sm w-money" ariaLabel={t('inv.price')} /></td>
                      {canSeeCost && <td><MoneyInput value={r.costFils} onChange={(v) => update(r.key, { costFils: v })} className="input input-sm w-money" ariaLabel={t('inv.cost')} /></td>}
                      <td><input className="input input-sm input-num" inputMode="numeric" value={r.reorderLevel} onChange={(e) => update(r.key, { reorderLevel: e.target.value.replace(/\D/g, '').slice(0, 5) })} aria-label={t('inv.reorder')} /></td>
                      <td>
                        {r.id === null ? (
                          <input className="input input-sm input-num" inputMode="numeric" value={r.openingQty} placeholder="0" onChange={(e) => update(r.key, { openingQty: e.target.value.replace(/\D/g, '').slice(0, 6) })} aria-label={t('inv.opening')} />
                        ) : (
                          <span className="num">{num(r.qtyOnHand)}</span>
                        )}
                      </td>
                      <td className="row-actions-cell">
                        {r.id === null ? (
                          <button type="button" className="icon-btn" aria-label={t('inv.removeRow')} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Icon name="close" size={18} /></button>
                        ) : (
                          <label className="check small"><input type="checkbox" checked={r.isActive} onChange={(e) => update(r.key, { isActive: e.target.checked })} />{t('inv.active')}</label>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
