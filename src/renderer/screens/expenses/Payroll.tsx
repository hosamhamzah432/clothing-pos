import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { EXPENSE_METHODS, dayOf, type ExpenseMethod } from '../../../shared/reports.ts';
import type { PayrollEntry } from '../../../shared/payroll.ts';
import { formatDay } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Icon } from '../../components/Icon.tsx';
import { METHOD_KEY } from './Expenses.tsx';

type Person = { id: number; name: string; isActive: boolean };
interface Draft {
  userId: number | null;
  amountFils: number | null;
  method: ExpenseMethod;
  paidOn: string;
  note: string;
}

const ym = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;

/**
 * Payroll, for the owner only. Every payment is also counted as an expense ("Payroll"), so it is in
 * expenses and net profit; who was paid what is shown only here.
 */
export function Payroll({ tabs }: { tabs: ReactNode }) {
  const { t, run, moneyExact: money, language, status, toast } = useApp();
  const now = new Date();
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [people, setPeople] = useState<Person[]>([]);
  const [rows, setRows] = useState<PayrollEntry[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<PayrollEntry | null>(null);
  const [reason, setReason] = useState('');
  const digits = status.settings.region.digits;
  const period = ym(month.y, month.m);
  const rtl = language === 'ar';
  const isThisMonth = month.y === now.getFullYear() && month.m === now.getMonth();
  const move = (d: -1 | 1) => setMonth(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));

  const load = useCallback(() => {
    run('payroll.list', { period }).then(setRows, () => setRows([]));
  }, [run, period]);
  useEffect(load, [load]);
  useEffect(() => {
    run('payroll.people', undefined).then(setPeople, () => setPeople([]));
  }, [run]);

  const total = (rows ?? []).reduce((a, r) => a + r.amountFils, 0);
  const paidIds = new Set((rows ?? []).map((r) => r.userId));
  const active = people.filter((p) => p.isActive);
  const unpaid = active.filter((p) => !paidIds.has(p.id));

  const openNew = (userId: number | null = null) =>
    setDraft({ userId, amountFils: null, method: 'cash', paidOn: dayOf(new Date()), note: '' });

  const save = async () => {
    if (!draft || draft.userId === null || !draft.amountFils) return;
    try {
      await run('payroll.add', { entry: { userId: draft.userId, period, amountFils: draft.amountFils, method: draft.method, paidOn: draft.paidOn, note: draft.note } });
      toast(t('common.saved'), 'success');
      setDraft(null);
      load();
    } catch {
      /* shown as a toast */
    }
  };

  const remove = async () => {
    if (!removing) return;
    try {
      await run('payroll.delete', { id: removing.id, reason });
      setRemoving(null);
      setReason('');
      load();
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <section className="page page-expenses">
      <header className="page-head">
        <h1 className="page-title">{t('prl.title')}</h1>
        {tabs}
        <div className="toolbar">
          <button type="button" className="btn btn-primary" onClick={() => openNew()} disabled={!people.length}>
            <Icon name="plus" size={18} />
            {t('prl.add')}
          </button>
        </div>
      </header>

      <div className="month-nav">
        <button type="button" className="icon-btn" onClick={() => move(-1)} aria-label={t('exp.prevMonth')}><Icon name={rtl ? 'chevronRight' : 'chevronLeft'} size={20} /></button>
        <h2 className="month-label">{formatDay(`${period}-00`, { language, digits })}</h2>
        <button type="button" className="icon-btn" onClick={() => move(1)} disabled={isThisMonth} aria-label={t('exp.nextMonth')}><Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={20} /></button>
      </div>

      <p className="muted pay-note"><Icon name="lock" size={16} /> {t('prl.private')}</p>

      {!rows ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <div className="exp-layout">
          <div className="panel panel-wide panel-flush">
            {rows.length === 0 ? (
              <div className="empty-state">
                <p className="muted">{t('prl.empty')}</p>
              </div>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>{t('prl.person')}</th><th>{t('exp.date')}</th><th>{t('exp.note')}</th><th className="num">{t('exp.amount')}</th><th /></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="strong">{r.name}</td>
                      <td className="nowrap">
                        <div>{formatDay(r.paidOn, { language, digits })}</div>
                        <div className="muted small">{t(METHOD_KEY[r.method])}</div>
                      </td>
                      <td className="muted">{r.note || '—'}</td>
                      <td className="num strong nowrap">{money(r.amountFils)}</td>
                      <td className="row-actions-cell">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoving(r)}>{t('common.delete')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td colSpan={3} className="strong">{t('prl.total')}</td><td className="num strong nowrap">{money(total)}</td><td /></tr>
                </tfoot>
              </table>
            )}
          </div>
          <aside className="panel">
            <h3>{t('prl.staff')}</h3>
            {active.length === 0 ? (
              <p className="muted">{t('prl.noStaff')}</p>
            ) : (
              <ul className="pay-people">
                {active.map((p) => (
                  <li key={p.id}>
                    <span>{p.name}</span>
                    {paidIds.has(p.id) ? (
                      <span className="pill pill-ok">{t('prl.paid')}</span>
                    ) : (
                      <button type="button" className="btn btn-sm" onClick={() => openNew(p.id)}>{t('prl.payNow')}</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {unpaid.length > 0 && rows.length > 0 && <p className="muted small">{t('prl.unpaidCount', { n: String(unpaid.length) })}</p>}
          </aside>
        </div>
      )}

      {draft && (
        <Modal
          title={t('prl.add')}
          onClose={() => setDraft(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={draft.userId === null || !draft.amountFils}>{t('common.save')}</button>
            </>
          }
        >
          <div className="grid-2">
            <Field label={t('prl.person')}>
              <select className="input" value={draft.userId ?? ''} onChange={(e) => setDraft({ ...draft, userId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t('prl.choose')}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{p.isActive ? p.name : `${p.name} (${t('common.inactive')})`}</option>
                ))}
              </select>
            </Field>
            <Field label={t('prl.month')}>
              <input className="input" readOnly value={formatDay(`${period}-00`, { language, digits })} />
            </Field>
            <Field label={t('exp.amount')}>
              <MoneyInput value={draft.amountFils} onChange={(v) => setDraft({ ...draft, amountFils: v })} />
            </Field>
            <Field label={t('exp.method')}>
              <select className="input" value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value as ExpenseMethod })}>
                {EXPENSE_METHODS.map((m) => <option key={m} value={m}>{t(METHOD_KEY[m])}</option>)}
              </select>
            </Field>
            <Field label={t('exp.date')}>
              <input className="input" type="date" value={draft.paidOn} max={dayOf(new Date())} onChange={(e) => setDraft({ ...draft, paidOn: e.target.value })} />
            </Field>
            <Field label={t('exp.note')}>
              <input className="input" maxLength={300} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}

      {removing && (
        <Modal
          title={t('prl.deleteTitle')}
          size="sm"
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRemoving(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-danger" onClick={() => void remove()}>{t('common.delete')}</button>
            </>
          }
        >
          <p>{t('prl.deleteBody', { name: removing.name, amount: money(removing.amountFils) })}</p>
          <Field label={t('exp.reason')}>
            <input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Modal>
      )}
    </section>
  );
}
