import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Level } from '../../../shared/permissions.ts';
import {
  EXPENSE_ICONS,
  EXPENSE_METHODS,
  dayOf,
  type Expense,
  type ExpenseCategory,
  type ExpenseInput,
  type ExpenseMethod,
} from '../../../shared/reports.ts';
import { formatDay } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Payroll } from './Payroll.tsx';

export const METHOD_KEY: Record<ExpenseMethod, MessageKey> = {
  till: 'exp.m.till',
  cash: 'exp.m.cash',
  card: 'exp.m.card',
  bank: 'exp.m.bank',
  cliq: 'exp.m.cliq',
};

function monthRange(y: number, m: number) {
  return { from: dayOf(new Date(y, m, 1)), to: dayOf(new Date(y, m + 1, 0)) };
}

/** Expenses, with a Payroll tab for the owner (payroll is only ever seen there). */
export function Expenses() {
  const { t, run, status } = useApp();
  const [owner, setOwner] = useState(false);
  const [tab, setTab] = useState<'expenses' | 'payroll'>('expenses');
  useEffect(() => {
    // Payroll is Hosam Fashion's only.
    if (status.store !== 'hosam') return setOwner(false);
    run('access.levels', { actions: ['payroll.manage'] }).then((l) => setOwner(l['payroll.manage'] === 'allowed'), () => setOwner(false));
  }, [run, status.store]);
  const tabs = owner ? (
    <nav className="tabs" aria-label={t('nav.expenses')}>
      <button type="button" className={tab === 'expenses' ? 'tab on' : 'tab'} aria-current={tab === 'expenses' ? 'page' : undefined} onClick={() => setTab('expenses')}>{t('nav.expenses')}</button>
      <button type="button" className={tab === 'payroll' ? 'tab on' : 'tab'} aria-current={tab === 'payroll' ? 'page' : undefined} onClick={() => setTab('payroll')}>{t('prl.tab')}</button>
    </nav>
  ) : null;
  return owner && tab === 'payroll' ? <Payroll tabs={tabs} /> : <ExpenseList tabs={tabs} />;
}

function ExpenseList({ tabs }: { tabs: ReactNode }) {
  // Amounts arrive ready to show (scaled in privacy view by the main process).
  const { t, run, moneyExact: money, num, language, status } = useApp();
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [levels, setLevels] = useState<Record<string, Level> | null>(null);
  const [cats, setCats] = useState<ExpenseCategory[]>([]);
  const [data, setData] = useState<{ rows: Expense[]; totalFils: number; shiftOpen: boolean } | null>(null);
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [managing, setManaging] = useState(false);
  const digits = status.settings.region.digits;

  useEffect(() => {
    run('access.levels', { actions: ['expense.create', 'expense.edit', 'expense.delete', 'expense.manage_categories', 'report.view_profit'] }).then(setLevels, () => setLevels({}));
  }, [run]);

  // The list shows salaries and rent: only for people fully allowed to manage expenses or see profit.
  const canView = levels !== null && ['expense.edit', 'expense.delete', 'report.view_profit'].some((a) => levels[a] === 'allowed');
  const load = useCallback(() => {
    if (!canView) return;
    const r = monthRange(ym.y, ym.m);
    run('expense.list', r).then(setData, () => setData({ rows: [], totalFils: 0, shiftOpen: false }));
  }, [run, ym, canView]);
  useEffect(() => {
    // People who may only add expenses still need to know whether a shift is open (to pay from the till).
    if (levels && !canView) run('shift.current', undefined).then((r) => setData({ rows: [], totalFils: 0, shiftOpen: r.shift !== null }), () => setData({ rows: [], totalFils: 0, shiftOpen: false }));
  }, [run, levels, canView]);

  useEffect(() => {
    run('expense.categories', undefined).then(setCats, () => setCats([]));
  }, [run]);
  useEffect(load, [load]);

  const can = (a: string) => levels !== null && levels[a] !== undefined && levels[a] !== 'denied';
  const isThisMonth = ym.y === now.getFullYear() && ym.m === now.getMonth();
  const monthLabel = formatDay(`${ym.y}-${String(ym.m + 1).padStart(2, '0')}-00`, { language, digits });
  const move = (d: -1 | 1) => setYm(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  const rtl = language === 'ar';
  const catName = (c: { categoryEn?: string; categoryAr?: string; nameEn?: string; nameAr?: string }) =>
    language === 'ar' ? c.categoryAr || c.nameAr || c.categoryEn || c.nameEn || '' : c.categoryEn || c.nameEn || c.categoryAr || c.nameAr || '';

  // Totals by category for the month, biggest first.
  const byCat = new Map<number, { cat: Expense; total: number }>();
  for (const e of data?.rows ?? []) {
    const x = byCat.get(e.categoryId);
    if (x) x.total += e.amountFils;
    else byCat.set(e.categoryId, { cat: e, total: e.amountFils });
  }
  const catTotals = [...byCat.values()].sort((a, b) => b.total - a.total);
  const top = catTotals[0]?.total ?? 0;

  return (
    <section className="page page-expenses">
      <header className="page-head">
        <h1 className="page-title">{t('nav.expenses')}</h1>
        {tabs}
        <div className="toolbar">
          {can('expense.manage_categories') && (
            <button type="button" className="btn" onClick={() => setManaging(true)}>{t('exp.categories')}</button>
          )}
          {can('expense.create') && (
            <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} />{t('exp.add')}</button>
          )}
        </div>
      </header>

      {levels && !canView ? (
        <div className="panel empty-state">
          <p className="muted">{t('exp.addOnly')}</p>
          {can('expense.create') && <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} />{t('exp.add')}</button>}
        </div>
      ) : (
      <>
      <div className="month-nav">
        <button type="button" className="icon-btn" onClick={() => move(-1)} aria-label={t('exp.prevMonth')}><Icon name={rtl ? 'chevronRight' : 'chevronLeft'} size={20} /></button>
        <h2 className="month-label">{monthLabel}</h2>
        <button type="button" className="icon-btn" onClick={() => move(1)} disabled={isThisMonth} aria-label={t('exp.nextMonth')}><Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={20} /></button>
      </div>

      {!data ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <div className="exp-layout">
          <div className="panel panel-wide panel-flush">
            {data.rows.length === 0 ? (
              <div className="empty-state">
                <p className="muted">{t('exp.empty')}</p>
                {can('expense.create') && <button type="button" className="btn" onClick={() => setEditing('new')}><Icon name="plus" size={18} />{t('exp.add')}</button>}
              </div>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>{t('exp.date')}</th><th>{t('exp.category')}</th><th>{t('exp.payee')}</th><th className="num">{t('exp.amount')}</th><th /></tr>
                </thead>
                <tbody>
                  {data.rows.map((e) => (
                    <tr key={e.id}>
                      <td className="nowrap">
                        <div>{formatDay(e.paidOn, { language, digits })}</div>
                        <div className="muted small">{t(METHOD_KEY[e.method])}</div>
                      </td>
                      <td><span className="item-cell"><Icon name={`x_${e.icon}`} size={18} />{catName(e)}</span></td>
                      <td>
                        <div className="strong">{e.payee || '—'}</div>
                        {e.note && <div className="muted small">{e.note}</div>}
                      </td>
                      <td className="num strong nowrap">{money(e.amountFils)}</td>
                      <td className="row-actions-cell">
                        <div className="row-actions">
                          {can('expense.edit') && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(e)}>{t('common.edit')}</button>}
                          {can('expense.delete') && <button type="button" className="btn btn-sm btn-ghost danger-text" onClick={() => setDeleting(e)}>{t('common.delete')}</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <aside className="panel exp-side">
            <div>
              <span className="stat-label">{t('exp.monthTotal')}</span>
              <strong className="kpi-value">{money(data.totalFils)}</strong>
              <span className="kpi-sub">{t('exp.countN', { n: num(data.rows.length) })}</span>
            </div>
            {catTotals.length > 0 && (
              <ul className="cat-bars">
                {catTotals.map(({ cat, total }) => (
                  <li key={cat.categoryId}>
                    <div className="cat-bar-head"><span className="item-cell"><Icon name={`x_${cat.icon}`} size={16} />{catName(cat)}</span><span className="num">{money(total)}</span></div>
                    <span className="meter"><span style={{ width: `${top ? Math.max(2, (total / top) * 100) : 0}%` }} /></span>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      )}
      </>
      )}

      {editing && (
        <ExpenseDialog
          expense={editing === 'new' ? null : editing}
          categories={cats}
          shiftOpen={data?.shiftOpen ?? false}
          onClose={() => setEditing(null)}
          onSaved={(e) => {
            setEditing(null);
            if (!canView) return;
            const d = new Date(`${e.paidOn}T12:00:00`);
            setYm({ y: d.getFullYear(), m: d.getMonth() });
            load();
          }}
        />
      )}
      {deleting && <DeleteDialog expense={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); load(); }} />}
      {managing && <CategoriesDialog categories={cats} onClose={() => setManaging(false)} onSaved={setCats} />}
    </section>
  );
}

function ExpenseDialog({
  expense,
  categories,
  shiftOpen,
  onClose,
  onSaved,
}: {
  expense: Expense | null;
  categories: ExpenseCategory[];
  shiftOpen: boolean;
  onClose(): void;
  onSaved(e: Expense): void;
}) {
  const { t, run, toast, language, money } = useApp();
  const today = dayOf(new Date());
  const fromTill = expense?.method === 'till';
  const [d, setD] = useState<ExpenseInput>(() =>
    expense
      ? { id: expense.id, categoryId: expense.categoryId, amountFils: expense.amountFils, paidOn: expense.paidOn, method: expense.method, payee: expense.payee, note: expense.note }
      : { categoryId: 0, amountFils: 0, paidOn: today, method: shiftOpen ? 'till' : 'cash', payee: '', note: '' },
  );
  const [error, setError] = useState<string | null>(null);
  const visible = categories.filter((c) => c.active || c.id === d.categoryId);
  const methods = EXPENSE_METHODS.filter((m) => (expense ? (fromTill ? m === 'till' : m !== 'till') : m !== 'till' || shiftOpen));
  const name = (c: ExpenseCategory) => (language === 'ar' ? c.nameAr || c.nameEn : c.nameEn || c.nameAr);

  const save = async () => {
    if (!d.amountFils) return setError(t('exp.needAmount'));
    if (!d.categoryId) return setError(t('exp.needCategory'));
    setError(null);
    try {
      const saved = await run('expense.save', { expense: d });
      toast(t('common.saved'), 'success');
      onSaved(saved);
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <Modal
      title={expense ? t('exp.edit') : t('exp.add')}
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button></>}
    >
      <div className="grid-2">
        <Field label={t('exp.amount')}>
          {fromTill ? (
            <input className="input input-money" value={money(d.amountFils)} disabled />
          ) : (
            <MoneyInput value={d.amountFils || null} onChange={(v) => setD({ ...d, amountFils: v ?? 0 })} className="input input-money input-lg" ariaLabel={t('exp.amount')} />
          )}
        </Field>
        <Field label={t('exp.date')}>
          <input
            className="input"
            type="date"
            value={d.paidOn}
            max={today}
            disabled={d.method === 'till'}
            onChange={(e) => setD({ ...d, paidOn: e.target.value })}
          />
        </Field>
      </div>

      <fieldset className="fieldset">
        <legend className="field-label">{t('exp.category')}</legend>
        <div className="icon-grid exp-cats">
          {visible.map((c) => (
            <button key={c.id} type="button" className={d.categoryId === c.id ? 'icon-choice on' : 'icon-choice'} aria-pressed={d.categoryId === c.id} onClick={() => setD({ ...d, categoryId: c.id })}>
              <Icon name={`x_${c.icon}`} size={24} />
              <span>{name(c)}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend className="field-label">{t('exp.method')}</legend>
        <div className="segmented">
          {methods.map((m) => (
            <button
              key={m}
              type="button"
              className={d.method === m ? 'on' : ''}
              aria-pressed={d.method === m}
              disabled={!!fromTill}
              onClick={() => setD({ ...d, method: m, paidOn: m === 'till' ? today : d.paidOn })}
            >
              {t(METHOD_KEY[m])}
            </button>
          ))}
        </div>
        {d.method === 'till' && <p className="field-hint">{fromTill ? t('exp.tillLocked') : t('exp.tillHint')}</p>}
        {!expense && !shiftOpen && <p className="field-hint">{t('exp.noShift')}</p>}
      </fieldset>

      <div className="grid-2">
        <Field label={`${t('exp.payee')} (${t('common.optional')})`}>
          <input className="input" value={d.payee} maxLength={80} onChange={(e) => setD({ ...d, payee: e.target.value })} />
        </Field>
        <Field label={`${t('exp.note')} (${t('common.optional')})`}>
          <input className="input" value={d.note} maxLength={300} onChange={(e) => setD({ ...d, note: e.target.value })} />
        </Field>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}

function DeleteDialog({ expense, onClose, onDone }: { expense: Expense; onClose(): void; onDone(): void }) {
  const { t, run, toast, moneyExact: money } = useApp();
  const [reason, setReason] = useState('');
  const go = async () => {
    try {
      await run('expense.delete', { id: expense.id, reason });
      toast(t('exp.deleted'), 'success');
      onDone();
    } catch {
      /* shown as a toast */
    }
  };
  return (
    <Modal
      title={t('exp.deleteTitle')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void go()}>{t('common.delete')}</button></>}
    >
      <p>{t('exp.deleteText', { amount: money(expense.amountFils) })}</p>
      {expense.method === 'till' && <p className="field-hint">{t('exp.deleteTill')}</p>}
      <Field label={`${t('exp.reason')} (${t('common.optional')})`}>
        <input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}

function CategoriesDialog({ categories, onClose, onSaved }: { categories: ExpenseCategory[]; onClose(): void; onSaved(list: ExpenseCategory[]): void }) {
  const { t, run, toast } = useApp();
  const [edit, setEdit] = useState<{ id?: number; nameEn: string; nameAr: string; icon: string } | null>(null);
  const save = async () => {
    if (!edit) return;
    try {
      onSaved(await run('expense.saveCategory', edit));
      toast(t('common.saved'), 'success');
      setEdit(null);
    } catch {
      /* shown as a toast */
    }
  };
  const toggle = async (c: ExpenseCategory) => {
    try {
      onSaved(await run('expense.saveCategory', { id: c.id, nameEn: c.nameEn, nameAr: c.nameAr, icon: c.icon, active: !c.active }));
    } catch {
      /* shown as a toast */
    }
  };
  return (
    <Modal title={t('exp.categories')} onClose={onClose} footer={<button type="button" className="btn" onClick={onClose}>{t('common.close')}</button>}>
      {edit ? (
        <div className="stack">
          <div className="grid-2">
            <Field label={t('exp.nameEn')}><input className="input" dir="ltr" value={edit.nameEn} onChange={(e) => setEdit({ ...edit, nameEn: e.target.value })} autoFocus /></Field>
            <Field label={t('exp.nameAr')}><input className="input" dir="rtl" value={edit.nameAr} onChange={(e) => setEdit({ ...edit, nameAr: e.target.value })} /></Field>
          </div>
          <div className="icon-grid exp-cats" role="group" aria-label={t('exp.icon')}>
            {EXPENSE_ICONS.map((i) => (
              <button key={i} type="button" className={edit.icon === i ? 'icon-choice on' : 'icon-choice'} aria-pressed={edit.icon === i} onClick={() => setEdit({ ...edit, icon: i })}>
                <Icon name={`x_${i}`} size={24} />
              </button>
            ))}
          </div>
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setEdit(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button>
          </div>
        </div>
      ) : (
        <>
          <table className="table table-dense">
            <tbody>
              {categories.map((c) => (
                <tr key={c.id} className={c.active ? '' : 'row-dim'}>
                  <td><span className="item-cell"><Icon name={`x_${c.icon}`} size={18} />{c.nameEn}</span></td>
                  <td dir="rtl">{c.nameAr}</td>
                  <td className="row-actions-cell">
                    <div className="row-actions">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEdit({ id: c.id, nameEn: c.nameEn, nameAr: c.nameAr, icon: c.icon })}>{t('common.edit')}</button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => void toggle(c)}>{c.active ? t('exp.hide') : t('exp.show')}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn" onClick={() => setEdit({ nameEn: '', nameAr: '', icon: 'other' })}><Icon name="plus" size={18} />{t('exp.addCategory')}</button>
        </>
      )}
    </Modal>
  );
}
