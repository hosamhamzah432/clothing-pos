import { useEffect, useState } from 'react';
import type { Supplier } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';

export function SupplierDialog({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose(): void; onSaved(list: Supplier[]): void }) {
  const { t, run, toast } = useApp();
  const [d, setD] = useState({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', notes: supplier?.notes ?? '', isActive: supplier?.isActive ?? true });
  const save = async () => {
    try {
      onSaved(await run('inv.saveSupplier', { id: supplier?.id ?? null, ...d }));
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };
  return (
    <Modal
      title={supplier ? t('sup.edit') : t('sup.add')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button></>}
    >
      <Field label={t('sup.name')}><input className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} autoFocus /></Field>
      <Field label={t('sup.phone')}><input className="input" dir="ltr" inputMode="tel" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
      <Field label={`${t('sup.notes')} (${t('common.optional')})`}><input className="input" value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
      {supplier && (
        <label className="check"><input type="checkbox" checked={d.isActive} onChange={(e) => setD({ ...d, isActive: e.target.checked })} /><span>{t('common.active')}</span></label>
      )}
    </Modal>
  );
}

export function SuppliersTab() {
  const { t, run } = useApp();
  const [list, setList] = useState<Supplier[] | null>(null);
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  useEffect(() => {
    run('inv.suppliers', undefined).then(setList, () => setList([]));
  }, [run]);
  return (
    <div className="panel">
      <header className="panel-head panel-head-row">
        <h2>{t('inv.suppliers')}</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} />{t('sup.add')}</button>
      </header>
      {!list ? (
        <p className="muted">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <p className="muted empty">{t('sup.empty')}</p>
      ) : (
        <table className="table">
          <thead><tr><th>{t('sup.name')}</th><th>{t('sup.phone')}</th><th>{t('sup.notes')}</th><th>{t('users.status')}</th><th /></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className={s.isActive ? '' : 'row-dim'}>
                <td className="strong">{s.name}</td>
                <td dir="ltr" className="align-start">{s.phone}</td>
                <td className="muted">{s.notes}</td>
                <td><span className={s.isActive ? 'pill pill-ok' : 'pill'}>{s.isActive ? t('common.active') : t('common.inactive')}</span></td>
                <td className="row-actions-cell"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(s)}>{t('common.edit')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <SupplierDialog supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(l) => { setList(l); setEditing(null); }} />}
    </div>
  );
}
