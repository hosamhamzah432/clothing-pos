import { useCallback, useEffect, useState } from 'react';
import type { Category, StockRow } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Modal } from '../../components/Modal.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { ItemPicker } from './ItemPicker.tsx';
import type { LabelRequest } from './LabelsTab.tsx';
import { localName, variantLabel } from './names.ts';

type Mode = 'list' | 'add' | 'new';
interface Line {
  row: StockRow;
  qty: string;
  unitCostFils: number | null;
}

/**
 * The outside storage: stock kept away from the shop and not for sale. Items can be put here
 * (new or existing), and brought into the shop when they arrive, where they can be sold.
 */
export function StorageTab({ onPrintLabels }: { onPrintLabels?(req: LabelRequest): void }) {
  const { t, run, language, num, toast } = useApp();
  const [rows, setRows] = useState<StockRow[] | null>(null);
  const [canSeeCost, setCanSeeCost] = useState(false);
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<Mode>('list');
  const [bring, setBring] = useState<Map<number, string>>(new Map());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [brought, setBrought] = useState<LabelRequest | null>(null);
  const [correcting, setCorrecting] = useState<StockRow | null>(null);

  const load = useCallback(() => {
    run('inv.stock', { outside: true, search: search.trim(), limit: 500 }).then((r) => { setRows(r.rows); setCanSeeCost(r.canSeeCost); }, () => setRows([]));
  }, [run, search]);
  useEffect(() => {
    const id = window.setTimeout(load, 200);
    return () => window.clearTimeout(id);
  }, [load]);

  const units = (rows ?? []).reduce((a, r) => a + r.qtyOutside, 0);
  const picked = [...bring.entries()].map(([id, q]) => ({ row: rows?.find((r) => r.variantId === id), qty: Number(q) || 0 })).filter((x) => x.row && x.qty > 0) as { row: StockRow; qty: number }[];
  const pickedUnits = picked.reduce((a, x) => a + x.qty, 0);
  const tooMany = picked.some((x) => x.qty > x.row.qtyOutside);

  const setQty = (r: StockRow, v: string) =>
    setBring((m) => {
      const n = new Map(m);
      if (v === '') n.delete(r.variantId);
      else n.set(r.variantId, v.replace(/\D/g, '').slice(0, 6));
      return n;
    });

  const bringIn = async () => {
    setBusy(true);
    try {
      await run('storage.bringIn', { lines: picked.map((x) => ({ variantId: x.row.variantId, qty: x.qty })), note });
      toast(t('st.broughtIn', { n: num(pickedUnits) }), 'success');
      setBrought(picked.map((x) => ({ row: x.row, copies: x.qty })));
      setBring(new Map());
      setNote('');
      load();
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'add') return <AddToStorage canSeeCost={canSeeCost} onDone={() => { setMode('list'); load(); }} />;
  if (mode === 'new') return <NewStorageItem onDone={() => { setMode('list'); load(); }} />;

  return (
    <div className="panel panel-wide">
      <header className="panel-head panel-head-row">
        <div>
          <h2>{t('st.title')}</h2>
          <p className="muted measure">{t('st.help')}</p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn" onClick={() => setMode('add')}><Icon name="plus" size={18} />{t('st.addExisting')}</button>
          <button type="button" className="btn btn-primary" onClick={() => setMode('new')}><Icon name="plus" size={18} />{t('st.addNew')}</button>
        </div>
      </header>

      {brought && brought.length > 0 && (
        <div className="callout callout-row">
          <Icon name="check" size={18} />
          <div><p>{t('st.inShopNow', { n: num(brought.reduce((a, b) => a + b.copies, 0)) })}</p></div>
          {onPrintLabels && <button type="button" className="btn btn-sm btn-primary" onClick={() => onPrintLabels(brought)}>{t('lbl.printThese')}</button>}
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={() => setBrought(null)}><Icon name="close" size={16} /></button>
        </div>
      )}

      <div className="toolbar">
        <div className="search">
          <Icon name="search" size={18} />
          <input className="input" type="search" placeholder={t('inv.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <span className="toolbar-spacer" />
        <span className="muted">{t('st.unitsHeld', { n: num(units) })}</span>
      </div>

      {!rows ? (
        <p className="muted">{t('common.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="muted empty">{search ? t('inv.noMatch') : t('st.empty')}</p>
      ) : (
        <table className="table table-edit">
          <thead>
            <tr>
              <th>{t('inv.item')}</th>
              <th>{t('inv.size')} · {t('inv.color')}</th>
              <th className="num">{t('st.outside')}</th>
              <th className="num">{t('st.inShop')}</th>
              <th>{t('st.bringQty')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const v = bring.get(r.variantId) ?? '';
              const over = (Number(v) || 0) > r.qtyOutside;
              return (
                <tr key={r.variantId} className={v ? 'row-on' : ''}>
                  <td className="strong">{localName(r, language)}</td>
                  <td>{variantLabel(r) || '—'}</td>
                  <td className="num strong">{num(r.qtyOutside)}</td>
                  <td className="num muted">{num(r.qtyOnHand)}</td>
                  <td>
                    <span className="inline-field">
                      <input className={over ? 'input input-sm input-num input-bad' : 'input input-sm input-num'} inputMode="numeric" value={v} placeholder="0" onChange={(e) => setQty(r, e.target.value)} aria-label={t('st.bringQty')} />
                      <button type="button" className="link-btn" onClick={() => setQty(r, String(r.qtyOutside))}>{t('st.all')}</button>
                    </span>
                  </td>
                  <td className="row-actions-cell">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCorrecting(r)}>{t('st.correct')}</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {picked.length > 0 && (
        <div className="bring-bar">
          <Field label={`${t('inv.note')} (${t('common.optional')})`}>
            <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <button type="button" className="btn btn-primary btn-lg" disabled={busy || tooMany} onClick={() => void bringIn()}>
            {t('st.bringIn', { n: num(pickedUnits) })}
          </button>
          {tooMany && <p className="form-error">{t('st.tooMany')}</p>}
        </div>
      )}

      {correcting && (
        <CorrectDialog
          row={correcting}
          onClose={() => setCorrecting(null)}
          onDone={() => {
            setCorrecting(null);
            load();
          }}
        />
      )}
    </div>
  );
}

/** Put more of existing items into the outside storage (a delivery that goes straight there). */
function AddToStorage({ canSeeCost, onDone }: { canSeeCost: boolean; onDone(): void }) {
  const { t, run, language, num, toast } = useApp();
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const add = (row: StockRow) =>
    setLines((ls) => {
      const i = ls.findIndex((l) => l.row.variantId === row.variantId);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: String((Number(l.qty) || 0) + 1) } : l));
      return [...ls, { row, qty: '1', unitCostFils: row.costFils }];
    });
  const units = lines.reduce((a, l) => a + (Number(l.qty) || 0), 0);
  const save = async () => {
    setBusy(true);
    try {
      await run('storage.add', { lines: lines.filter((l) => Number(l.qty) > 0).map((l) => ({ variantId: l.row.variantId, qty: Number(l.qty), unitCostFils: l.unitCostFils ?? undefined })), note });
      toast(t('st.added', { n: num(units) }), 'success');
      onDone();
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel panel-wide">
      <header className="panel-head">
        <h2>{t('st.addExisting')}</h2>
        <p className="muted measure">{t('st.addHelp')}</p>
      </header>
      <ItemPicker placeholder={t('rcv.scan')} onPick={add} />
      {lines.length === 0 ? (
        <p className="muted empty">{t('rcv.empty')}</p>
      ) : (
        <table className="table table-edit">
          <thead><tr><th>{t('inv.item')}</th><th>{t('inv.size')} · {t('inv.color')}</th><th>{t('rcv.qty')}</th>{canSeeCost && <th>{t('rcv.unitCost')}</th>}<th /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.row.variantId}>
                <td className="strong">{localName(l.row, language)}</td>
                <td>{variantLabel(l.row) || '—'}</td>
                <td><input className="input input-sm input-num" inputMode="numeric" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value.replace(/\D/g, '').slice(0, 6) } : x)))} aria-label={t('rcv.qty')} /></td>
                {canSeeCost && <td><MoneyInput value={l.unitCostFils} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, unitCostFils: v } : x)))} className="input input-sm w-money" ariaLabel={t('rcv.unitCost')} /></td>}
                <td className="row-actions-cell"><button type="button" className="icon-btn" aria-label={t('inv.removeRow')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Field label={`${t('inv.note')} (${t('common.optional')})`}>
        <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onDone}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={busy || units === 0} onClick={() => void save()}>{t('st.addUnits', { n: num(units) })}</button>
      </div>
    </div>
  );
}

/** A brand-new item that goes straight into the outside storage. Only the name is needed. */
function NewStorageItem({ onDone }: { onDone(): void }) {
  const { t, run, toast, language } = useApp();
  const [cats, setCats] = useState<Category[]>([]);
  const [d, setD] = useState({ name: '', categoryId: null as number | null, size: '', color: '', priceFils: null as number | null, qty: '1' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    run('inv.categories', {}).then(setCats, () => setCats([]));
  }, [run]);
  const save = async () => {
    setBusy(true);
    const isAr = /[\u0600-\u06FF]/.test(d.name);
    try {
      await run('inv.saveProduct', {
        id: null,
        product: {
          categoryId: d.categoryId ?? 0,
          nameEn: isAr ? '' : d.name.trim(),
          nameAr: isAr ? d.name.trim() : '',
          type: '', brand: '', supplierId: null, notes: '',
          variants: [{ id: null, size: d.size.trim(), color: d.color.trim(), barcode: '', costFils: 0, priceFils: d.priceFils ?? 0, reorderLevel: 0, openingQty: 0, openingOutside: Number(d.qty) || 0 }],
        },
      });
      toast(t('common.saved'), 'success');
      onDone();
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel">
      <header className="panel-head">
        <h2>{t('st.addNew')}</h2>
        <p className="muted measure">{t('st.newHelp')}</p>
      </header>
      <div className="grid-2">
        <Field label={t('inv.name')}>
          <input className="input" dir="auto" value={d.name} maxLength={100} onChange={(e) => setD({ ...d, name: e.target.value })} autoFocus />
        </Field>
        <Field label={`${t('st.howMany')}`}>
          <input className="input input-num" inputMode="numeric" value={d.qty} onChange={(e) => setD({ ...d, qty: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
        </Field>
        <Field label={`${t('inv.category')} (${t('common.optional')})`}>
          <select className="input" value={d.categoryId ?? ''} onChange={(e) => setD({ ...d, categoryId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">—</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{localName(c, language)}</option>)}
          </select>
        </Field>
        <Field label={`${t('inv.price')} (${t('common.optional')})`}>
          <MoneyInput value={d.priceFils} onChange={(v) => setD({ ...d, priceFils: v })} />
        </Field>
        <Field label={`${t('inv.size')} (${t('common.optional')})`}>
          <input className="input" value={d.size} maxLength={40} onChange={(e) => setD({ ...d, size: e.target.value })} />
        </Field>
        <Field label={`${t('inv.color')} (${t('common.optional')})`}>
          <input className="input" value={d.color} maxLength={40} onChange={(e) => setD({ ...d, color: e.target.value })} />
        </Field>
      </div>
      <p className="field-hint">{t('st.newHint')}</p>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onDone}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={busy || !d.name.trim()} onClick={() => void save()}>{t('common.save')}</button>
      </div>
    </div>
  );
}

function CorrectDialog({ row, onClose, onDone }: { row: StockRow; onClose(): void; onDone(): void }) {
  const { t, run, language, num, toast } = useApp();
  const [qty, setQty] = useState(String(row.qtyOutside));
  const [note, setNote] = useState('');
  const save = async () => {
    try {
      await run('storage.setQty', { variantId: row.variantId, qty: Number(qty) || 0, note });
      toast(t('inv.adjusted'), 'success');
      onDone();
    } catch {
      /* shown as a toast */
    }
  };
  return (
    <Modal
      title={t('st.correctTitle', { name: `${localName(row, language)} ${variantLabel(row)}` })}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button></>}
    >
      <p className="muted">{t('st.correctHelp', { qty: num(row.qtyOutside) })}</p>
      <Field label={t('inv.newQty')}>
        <input className="input input-num" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 6))} />
      </Field>
      <Field label={`${t('inv.note')} (${t('common.optional')})`}>
        <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}
