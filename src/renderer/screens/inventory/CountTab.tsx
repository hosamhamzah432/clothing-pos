import { useCallback, useEffect, useRef, useState } from 'react';
import type { Category } from '../../../shared/inventory.ts';
import type { CountLine, CountSummary } from '../../../shared/counts.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Modal } from '../../components/Modal.tsx';
import { ApiError } from '../../api.ts';
import type { MessageKey } from '../../i18n/i18n.ts';
import { localName, variantLabel } from './names.ts';

type Filter = 'all' | 'uncounted' | 'differences';

export function CountTab({ canStart }: { canStart: boolean }) {
  const { t, run, language, num, money } = useApp();
  const [counts, setCounts] = useState<CountSummary[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const [scope, setScope] = useState<'full' | 'category'>('full');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [note, setNote] = useState('');

  // A count in progress opens straight away the first time; after that, Back shows the list.
  const autoOpened = useRef(false);
  const load = useCallback(() => {
    run('count.list', undefined).then((list) => {
      setCounts(list);
      const open = list.find((c) => c.status === 'open');
      if (open && !autoOpened.current) setViewing(open.id);
      autoOpened.current = true;
    }, () => setCounts([]));
  }, [run]);

  useEffect(load, [load]);
  useEffect(() => {
    run('inv.categories', {}).then((c) => {
      setCategories(c);
      setCategoryId(c.find((x) => !x.parentId)?.id ?? null);
    }, () => setCategories([]));
  }, [run]);

  const start = async () => {
    try {
      const { id } = await run('count.start', { scope, categoryId: scope === 'category' ? categoryId : null, note });
      setNote('');
      setViewing(id);
      load();
    } catch {
      /* shown as a toast */
    }
  };

  if (viewing !== null) {
    return <CountSession id={viewing} canStart={canStart} onClose={() => { setViewing(null); load(); }} />;
  }
  if (!counts) return <p className="muted">{t('common.loading')}</p>;
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  const catName = (id: number | null) => {
    const c = categories.find((x) => x.id === id);
    return c ? localName(c, language) : t('cnt.whole');
  };

  return (
    <div className="stack">
      {canStart && (
        <form className="panel" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <header className="panel-head">
            <h2>{t('cnt.start')}</h2>
            <p className="muted measure">{t('cnt.help')}</p>
          </header>
          <div className="grid-3">
            <Field label={t('cnt.scope')}>
              <div className="segmented">
                <button type="button" className={scope === 'full' ? 'on' : ''} onClick={() => setScope('full')}>{t('cnt.whole')}</button>
                <button type="button" className={scope === 'category' ? 'on' : ''} onClick={() => setScope('category')} disabled={categories.length === 0}>{t('cnt.oneCategory')}</button>
              </div>
            </Field>
            {scope === 'category' && (
              <Field label={t('inv.category')}>
                <select className="input" value={categoryId ?? ''} onChange={(e) => setCategoryId(Number(e.target.value))}>
                  {categories.filter((c) => !c.parentId).map((c) => <option key={c.id} value={c.id}>{localName(c, language)}</option>)}
                </select>
              </Field>
            )}
            <Field label={`${t('cnt.note')} (${t('common.optional')})`}>
              <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary">{t('cnt.start')}</button>
          </div>
        </form>
      )}

      <div className="panel panel-wide">
        <header className="panel-head"><h2>{t('cnt.history')}</h2></header>
        {counts.length === 0 ? (
          <p className="muted empty">{t('cnt.none')}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t('cnt.started')}</th>
                <th>{t('cnt.scope')}</th>
                <th>{t('users.status')}</th>
                <th className="num">{t('cnt.counted')}</th>
                <th className="num">{t('cnt.missing')}</th>
                <th className="num">{t('cnt.extra')}</th>
                <th className="num">{t('cnt.value')}</th>
                <th>{t('cnt.by')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id}>
                  <td className="nowrap">{num(new Date(c.startedAt).toLocaleString(locale))}{c.note && <span className="muted small block">{c.note}</span>}</td>
                  <td>{c.scope === 'full' ? t('cnt.whole') : catName(c.categoryId)}</td>
                  <td><span className={c.status === 'applied' ? 'pill pill-ok' : 'pill'}>{t(`cnt.status.${c.status}` as MessageKey)}</span></td>
                  <td className="num">{num(c.counted)} / {num(c.lines)}</td>
                  <td className="num">{c.status === 'cancelled' ? '' : num(c.missingUnits)}</td>
                  <td className="num">{c.status === 'cancelled' ? '' : num(c.extraUnits)}</td>
                  <td className="num">{c.varianceCostFils === null || c.status === 'cancelled' ? '' : money(c.varianceCostFils)}</td>
                  <td>{c.startedBy}{c.approvedBy ? ` (${c.approvedBy})` : ''}</td>
                  <td className="row-actions-cell"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setViewing(c.id)}>{t('cnt.view')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function CountSession({ id, canStart, onClose }: { id: number; canStart: boolean; onClose(): void }) {
  const { t, run, language, num, money, toast, errorText } = useApp();
  const [filter, setFilter] = useState<Filter>('all');
  const [data, setData] = useState<{ summary: CountSummary; lines: CountLine[]; canApply: boolean } | null>(null);
  const [code, setCode] = useState('');
  const [flash, setFlash] = useState<{ text: string; ok: boolean } | null>(null);
  const [applying, setApplying] = useState(false);
  const [uncountedAsZero, setUncountedAsZero] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await run('count.get', { id, filter }));
    } catch {
      onClose();
    }
  }, [run, id, filter, onClose]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = data?.summary.status === 'open';

  const scan = async () => {
    const barcode = code.trim();
    if (!barcode) return;
    setCode('');
    try {
      const { variantId } = await run('count.scan', { id, barcode }, { quiet: true });
      const fresh = await run('count.get', { id, filter });
      setData(fresh);
      const line = fresh.lines.find((l) => l.variantId === variantId);
      setFlash({ text: line ? t('cnt.scanned', { name: `${localName(line, language)} ${variantLabel(line)}`, qty: num(line.countedQty ?? 0) }) : barcode, ok: true });
    } catch (e) {
      setFlash({ text: e instanceof ApiError ? errorText(e.shape) : barcode, ok: false });
    }
    scanRef.current?.focus();
  };

  const setCounted = async (variantId: number, value: string) => {
    const qty = value.trim() === '' ? null : Number(value);
    if (qty !== null && (!Number.isInteger(qty) || qty < 0)) return;
    try {
      await run('count.set', { id, variantId, qty });
      await load();
    } catch {
      /* shown as a toast */
    }
  };

  const apply = async () => {
    try {
      await run('count.apply', { id, uncountedAsZero });
      toast(t('cnt.applied'), 'success');
      setApplying(false);
      await load();
    } catch {
      /* shown as a toast */
    }
  };

  const cancel = async () => {
    if (!window.confirm(t('cnt.cancelConfirm'))) return;
    try {
      await run('count.cancel', { id });
      onClose();
    } catch {
      /* shown as a toast */
    }
  };

  if (!data) return <p className="muted">{t('common.loading')}</p>;
  const s = data.summary;
  const showExpected = data.lines.some((l) => l.expectedQty !== null) || data.canApply;
  const uncounted = s.lines - s.counted;

  return (
    <div className="stack">
      <div className="toolbar">
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t('cnt.back')}</button>
        <h2 className="count-title">{open ? t('cnt.inProgress') : t('cnt.report')}</h2>
        <span className={s.status === 'applied' ? 'pill pill-ok' : 'pill'}>{t(`cnt.status.${s.status}` as MessageKey)}</span>
        <span className="toolbar-spacer" />
        {open && canStart && <button type="button" className="btn btn-ghost" onClick={() => void cancel()}>{t('cnt.cancel')}</button>}
        {open && data.canApply && <button type="button" className="btn btn-primary" onClick={() => setApplying(true)}>{t('cnt.apply')}</button>}
      </div>

      <div className="stat-row">
        <div className="stat">
          <span className="stat-label">{t('cnt.counted')}</span>
          <span className="stat-value">{t('cnt.progress', { counted: s.counted, lines: s.lines })}</span>
          <span className="meter"><span style={{ width: `${s.lines ? (s.counted / s.lines) * 100 : 0}%` }} /></span>
        </div>
        {showExpected && (
          <>
            <div className="stat"><span className="stat-label">{t('cnt.missing')}</span><span className={`stat-value ${s.missingUnits ? 'neg' : ''}`}>{num(s.missingUnits)}</span></div>
            <div className="stat"><span className="stat-label">{t('cnt.extra')}</span><span className="stat-value">{num(s.extraUnits)}</span></div>
            {s.varianceCostFils !== null && (
              <div className="stat"><span className="stat-label">{t('cnt.value')}</span><span className={`stat-value ${s.varianceCostFils < 0 ? 'neg' : ''}`}>{money(s.varianceCostFils)}</span></div>
            )}
          </>
        )}
      </div>

      {open && (
        <div className="scan-box">
          <div className="search search-xl">
            <Icon name="search" size={22} />
            <input
              ref={scanRef}
              className="input"
              value={code}
              placeholder={t('cnt.scan')}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void scan(); } }}
              autoFocus
            />
          </div>
          {flash && <p className={flash.ok ? 'scan-flash ok' : 'scan-flash bad'} role="status">{flash.text}</p>}
          {!showExpected && <p className="field-hint">{t('cnt.blind')}</p>}
        </div>
      )}

      <div className="segmented">
        {(['all', 'uncounted', ...(showExpected ? ['differences'] : [])] as Filter[]).map((f) => (
          <button key={f} type="button" className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
            {t(f === 'all' ? 'cnt.filterAll' : f === 'uncounted' ? 'cnt.filterUncounted' : 'cnt.filterDiff')}
          </button>
        ))}
      </div>

      <div className="panel panel-wide panel-flush">
        <table className="table">
          <thead>
            <tr>
              <th>{t('inv.item')}</th>
              <th>{t('inv.size')} · {t('inv.color')}</th>
              <th>{t('inv.barcode')}</th>
              {showExpected && <th className="num">{t('cnt.expected')}</th>}
              <th className="num">{t('cnt.counted')}</th>
              {showExpected && <th className="num">{t('cnt.difference')}</th>}
              {showExpected && s.varianceCostFils !== null && <th className="num">{t('cnt.value')}</th>}
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l) => (
              <tr key={l.variantId} className={l.countedQty === null ? 'row-dim' : ''}>
                <td className="strong">{localName(l, language)}</td>
                <td>{variantLabel(l) || '—'}</td>
                <td className="mono muted">{l.barcode}</td>
                {showExpected && <td className="num">{l.expectedQty === null ? '' : num(l.expectedQty)}</td>}
                <td className="num">
                  {open ? (
                    <input
                      key={`${l.variantId}-${l.countedQty}`}
                      className="input input-sm input-num"
                      inputMode="numeric"
                      defaultValue={l.countedQty ?? ''}
                      aria-label={t('cnt.counted')}
                      onBlur={(e) => { if (e.target.value !== String(l.countedQty ?? '')) void setCounted(l.variantId, e.target.value.replace(/\D/g, '')); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    />
                  ) : l.countedQty === null ? '—' : num(l.countedQty)}
                </td>
                {showExpected && (
                  <td className={`num strong ${l.varianceQty ? (l.varianceQty < 0 ? 'neg' : 'pos') : ''}`}>
                    {l.varianceQty === null ? '' : num(l.varianceQty > 0 ? `+${l.varianceQty}` : l.varianceQty)}
                  </td>
                )}
                {showExpected && s.varianceCostFils !== null && <td className="num muted">{l.varianceCostFils ? money(l.varianceCostFils) : ''}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {applying && (
        <Modal
          title={t('cnt.applyTitle')}
          size="sm"
          onClose={() => setApplying(false)}
          footer={<><button type="button" className="btn" onClick={() => setApplying(false)}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void apply()}>{t('cnt.apply')}</button></>}
        >
          <p>{t('cnt.applyBody', { count: s.differences })}</p>
          {uncounted > 0 && (
            <>
              <p className="strong">{t('cnt.uncounted', { count: uncounted })}</p>
              <label className="check"><input type="radio" name="uncounted" checked={!uncountedAsZero} onChange={() => setUncountedAsZero(false)} /><span>{t('cnt.uncountedKeep')}</span></label>
              <label className="check"><input type="radio" name="uncounted" checked={uncountedAsZero} onChange={() => setUncountedAsZero(true)} /><span>{t('cnt.uncountedZero')}</span></label>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
