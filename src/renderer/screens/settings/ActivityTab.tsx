import { useEffect, useState } from 'react';
import type { AuditRow } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { hasKey, type MessageKey } from '../../i18n/i18n.ts';

const FILTERS: { prefix: string; label: MessageKey }[] = [
  { prefix: '', label: 'activity.all' },
  { prefix: 'auth.', label: 'activity.filterAuth' },
  { prefix: 'user.', label: 'activity.filterUsers' },
  { prefix: 'settings.', label: 'activity.filterSettings' },
  { prefix: 'permission.', label: 'activity.filterPermissions' },
  { prefix: 'sale.|refund.|shift.|cash.', label: 'activity.filterSales' },
  { prefix: 'product.|stock.|category.|supplier.|inventory.|size_preset.', label: 'activity.filterInventory' },
];
const PAGE = 50;

function summarize(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') return String(v);
  return Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => `${k}: ${typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x)}`)
    .join(' · ');
}

export function ActivityTab() {
  const { t, run, language, num } = useApp();
  const [prefix, setPrefix] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ rows: AuditRow[]; total: number } | null>(null);

  useEffect(() => {
    run('audit.list', { actionPrefix: prefix || undefined, limit: PAGE, offset }).then(setData, () => setData({ rows: [], total: 0 }));
  }, [run, prefix, offset]);

  const label = (key: string) => (hasKey(`log.${key}`) ? t(`log.${key}` as MessageKey) : hasKey(`actions.${key}`) ? t(`actions.${key}` as MessageKey) : key);
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';

  return (
    <div className="panel panel-wide">
      <header className="panel-head">
        <h2>{t('activity.heading')}</h2>
        <p className="muted">{t('activity.help')}</p>
      </header>
      <div className="segmented">
        {FILTERS.map((f) => (
          <button key={f.prefix} type="button" className={prefix === f.prefix ? 'on' : ''} onClick={() => { setPrefix(f.prefix); setOffset(0); }}>
            {t(f.label)}
          </button>
        ))}
      </div>
      {!data ? (
        <p className="muted">{t('common.loading')}</p>
      ) : data.rows.length === 0 ? (
        <p className="muted empty">{t('activity.empty')}</p>
      ) : (
        <>
          <table className="table table-dense">
            <thead>
              <tr>
                <th>{t('activity.time')}</th>
                <th>{t('activity.person')}</th>
                <th>{t('activity.action')}</th>
                <th>{t('activity.approvedBy')}</th>
                <th>{t('activity.details')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap muted">{num(new Date(r.at).toLocaleString(locale))}</td>
                  <td>{r.userName ?? '—'}</td>
                  <td className="strong">{label(r.actionKey)}</td>
                  <td>{r.approverName ?? ''}</td>
                  <td className="details" dir="ltr">{summarize(r.after ?? r.before)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <button type="button" className="btn btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('activity.newer')}</button>
            <span className="muted">{t('activity.page', { from: offset + 1, to: offset + data.rows.length, total: data.total })}</span>
            <button type="button" className="btn btn-sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>{t('activity.older')}</button>
          </div>
        </>
      )}
    </div>
  );
}
