import { useEffect, useState } from 'react';
import type { StockRow, Supplier } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Icon } from '../../components/Icon.tsx';
import { ItemPicker } from './ItemPicker.tsx';
import { SupplierDialog } from './SuppliersTab.tsx';
import { localName, variantLabel } from './names.ts';
import type { LabelRequest } from './LabelsTab.tsx';

interface Line {
  row: StockRow;
  qty: string;
  unitCostFils: number | null;
}

export function ReceiveTab({ onPrintLabels }: { onPrintLabels?(req: LabelRequest): void }) {
  const { t, run, language, money, toast, num } = useApp();
  const [lastDelivery, setLastDelivery] = useState<LabelRequest | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [busy, setBusy] = useState(false);
  const [canSeeCost, setCanSeeCost] = useState(false);

  useEffect(() => {
    run('inv.suppliers', undefined).then(setSuppliers, () => setSuppliers([]));
    run('inv.stock', { limit: 1 }).then((r) => setCanSeeCost(r.canSeeCost), () => setCanSeeCost(false));
  }, [run]);

  const add = (row: StockRow) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.row.variantId === row.variantId);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: String((Number(l.qty) || 0) + 1) } : l));
      return [...ls, { row, qty: '1', unitCostFils: row.costFils }];
    });
  };

  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (l.unitCostFils ?? 0), 0);

  const save = async () => {
    setBusy(true);
    try {
      await run('inv.receive', {
        supplierId, reference, notes,
        lines: lines.map((l) => ({ variantId: l.row.variantId, qty: Number(l.qty) || 0, unitCostFils: l.unitCostFils ?? 0 })),
      });
      toast(t('rcv.saved'), 'success');
      setLastDelivery(lines.filter((l) => Number(l.qty) > 0).map((l) => ({ row: l.row, copies: Number(l.qty) })));
      setLines([]);
      setReference('');
      setNotes('');
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel panel-wide">
      <header className="panel-head">
        <h2>{t('rcv.title')}</h2>
        <p className="muted measure">{t('rcv.help')}</p>
      </header>
      {lastDelivery && lastDelivery.length > 0 && onPrintLabels && (
        <div className="callout callout-row">
          <Icon name="check" size={18} />
          <div><p>{t('lbl.deliveryReady', { n: num(lastDelivery.reduce((a, l) => a + l.copies, 0)) })}</p></div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onPrintLabels(lastDelivery)}>{t('lbl.printThese')}</button>
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={() => setLastDelivery(null)}><Icon name="close" size={16} /></button>
        </div>
      )}
      <div className="grid-3">
        <Field label={t('inv.supplier')}>
          <div className="row-actions nowrap-row">
            <select className="input" value={supplierId ?? ''} onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t('inv.noSupplier')}</option>
              {suppliers.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button type="button" className="btn" onClick={() => setAddingSupplier(true)}><Icon name="plus" size={16} />{t('rcv.addSupplier')}</button>
          </div>
        </Field>
        <Field label={`${t('rcv.reference')} (${t('common.optional')})`}><input className="input" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} /></Field>
        <Field label={`${t('inv.notes')} (${t('common.optional')})`}><input className="input" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>

      <ItemPicker onPick={add} placeholder={t('rcv.scan')} />

      {lines.length === 0 ? (
        <p className="muted empty">{t('rcv.empty')}</p>
      ) : (
        <table className="table table-edit">
          <thead>
            <tr>
              <th>{t('inv.item')}</th>
              <th>{t('inv.size')} · {t('inv.color')}</th>
              <th>{t('rcv.qty')}</th>
              {canSeeCost && <th>{t('rcv.unitCost')}</th>}
              {canSeeCost && <th className="num">{t('rcv.lineTotal')}</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.row.variantId}>
                <td className="strong">{localName(l.row, language)}</td>
                <td>{variantLabel(l.row)}</td>
                <td><input className="input input-sm input-num" inputMode="numeric" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value.replace(/\D/g, '').slice(0, 6) } : x)))} aria-label={t('rcv.qty')} /></td>
                {canSeeCost && <td><MoneyInput value={l.unitCostFils} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, unitCostFils: v } : x)))} className="input input-sm w-money" ariaLabel={t('rcv.unitCost')} /></td>}
                {canSeeCost && <td className="num">{money((Number(l.qty) || 0) * (l.unitCostFils ?? 0))}</td>}
                <td className="row-actions-cell"><button type="button" className="icon-btn" aria-label={t('inv.removeRow')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button></td>
              </tr>
            ))}
          </tbody>
          {canSeeCost && (
            <tfoot>
              <tr>
                <td colSpan={4} className="strong">{t('rcv.total')}</td>
                <td className="num strong">{money(total)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" disabled={busy || lines.length === 0} onClick={() => void save()}>{t('rcv.save')}</button>
      </div>
      {addingSupplier && (
        <SupplierDialog
          supplier={null}
          onClose={() => setAddingSupplier(false)}
          onSaved={(list) => {
            setSuppliers(list);
            setSupplierId(list.reduce((m, s) => Math.max(m, s.id), 0) || null);
            setAddingSupplier(false);
          }}
        />
      )}
    </div>
  );
}
