import { useEffect, useState } from 'react';
import type { ChecksReport, Flag, Severity } from '../../../shared/checks.ts';
import { dayOf, type DateRange } from '../../../shared/reports.ts';
import { flagText, formatDay } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import { ApiError } from '../../api.ts';
import type { MessageKey } from '../../i18n/i18n.ts';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { PeriodBar, type Period } from './Period.tsx';
import { ExportButtons, useExport } from './Export.tsx';

const SEVERITY_KEY: Record<Severity, MessageKey> = { high: 'chk.sev.high', medium: 'chk.sev.medium', low: 'chk.sev.low' };

export function ChecksView({ canExport, period }: { canExport: boolean; period: Period }) {
  const { t, run, status, language, moneyExact, moneySigned, num } = useApp();
  const { range } = period;
  const digits = status.settings.region.digits;
  const [rep, setRep] = useState<ChecksReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [reviewing, setReviewing] = useState<Flag | null>(null);
  // Bumped after marking an item, so the reload goes through the same effect (and is cancelled the same way).
  const [tick, setTick] = useState(0);
  const exporter = useExport('checks', range);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(false);
    run('checks.report', { range }).then(
      (r) => live && (setRep(r), setLoading(false)),
      () => live && (setRep(null), setFailed(true), setLoading(false)),
    );
    return () => {
      live = false;
    };
  }, [run, range, tick]);

  const ctx = { t: (k: string, v?: Record<string, string | number>) => t(k as MessageKey, v), language, digits, currency: status.settings.region.currency };
  const when = (iso: string) => {
    const d = new Date(iso);
    const time = new Intl.DateTimeFormat(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(d);
    return `${formatDay(dayOf(d), { language, digits })}, ${num(time)}`;
  };
  const signed = moneySigned;
  const s = rep?.summary;
  const flags = rep ? (showAll ? rep.flags : rep.flags.filter((f) => !f.review)) : [];

  return (
    <div className="report-page">
      <PeriodBar period={period}>
        {canExport && <ExportButtons onExport={(f) => void exporter.go(f)} busy={exporter.busy || loading || failed || !rep} />}
      </PeriodBar>

      {failed && <p className="muted empty">{t('rpt.couldNotLoad')}</p>}
      {rep && s && (
        <div className={loading ? 'report-body is-loading' : 'report-body'} aria-busy={loading}>
          <div className="kpi-row">
            <div className={s.high > 0 ? 'kpi kpi-hero kpi-alert' : 'kpi kpi-hero'}>
              <span className="stat-label">{t('chk.toReview')}</span>
              <strong className="kpi-value">{num(s.toReview)}</strong>
              <span className="kpi-sub">{s.high > 0 ? t('chk.highN', { n: num(s.high) }) : t('chk.noneHigh')}</span>
            </div>
            <div className="kpi">
              <span className="stat-label">{t('chk.cashDiff')}</span>
              <strong className={s.cashDifferenceFils < 0 ? 'kpi-value neg' : 'kpi-value'}>{signed(s.cashDifferenceFils)}</strong>
              <span className="kpi-sub">{t('chk.shiftsOffOf', { n: num(s.shiftsOff), total: num(s.shiftsClosed) })}</span>
            </div>
            <div className="kpi">
              <span className="stat-label">{t('chk.stockLoss')}</span>
              <strong className={s.stockLossFils > 0 ? 'kpi-value neg' : 'kpi-value'}>{moneyExact(s.stockLossFils)}</strong>
              <span className="kpi-sub">{t('chk.atCost')}</span>
            </div>
          </div>

          <div className="panel panel-wide">
            <header className="panel-head panel-head-row">
              <div>
                <h2>{t('chk.flags')}</h2>
                <p className="muted small">{t('chk.flagsHelp')}</p>
              </div>
              <div className="segmented seg-sm" role="group" aria-label={t('chk.flags')}>
                <button type="button" className={showAll ? '' : 'on'} aria-pressed={!showAll} onClick={() => setShowAll(false)}>{t('chk.open')}</button>
                <button type="button" className={showAll ? 'on' : ''} aria-pressed={showAll} onClick={() => setShowAll(true)}>{t('chk.all')}</button>
              </div>
            </header>
            {flags.length === 0 ? (
              <p className="muted">{rep.flags.length === 0 ? t('chk.nothing') : t('chk.allChecked')}</p>
            ) : (
              <ul className="flag-list">
                {flags.map((f) => {
                  const x = flagText(f, ctx);
                  return (
                    <li key={`${f.kind}:${f.refId}`} className={f.review ? 'flag is-reviewed' : 'flag'}>
                      <span className={`sev sev-${f.severity}`}>{t(SEVERITY_KEY[f.severity])}</span>
                      <div className="flag-main">
                        <strong>{x.title}</strong>
                        {x.text && <span>{x.text}</span>}
                        <span className="flag-meta">
                          <span>{when(f.at)}</span>
                          {f.userName && <span>{t('chk.byName', { name: f.userName })}</span>}
                          {f.approverName && <span>{t('chk.approvedByName', { name: f.approverName })}</span>}
                        </span>
                        {f.review && (
                          <span className="flag-review">{t('chk.checkedBy', { name: f.review.by })}{f.review.note ? ` — ${f.review.note}` : ''}</span>
                        )}
                      </div>
                      <span className={f.amountFils !== null && f.amountFils < 0 ? 'flag-amount neg' : 'flag-amount'}>{f.amountFils !== null ? signed(f.amountFils) : ''}</span>
                      {!f.review && (
                        <button type="button" className="btn btn-sm" onClick={() => setReviewing(f)}>{t('chk.markChecked')}</button>
                      )}
                      {f.review && <span />}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="report-grid">
            <div className="panel panel-wide span-all">
              <header className="panel-head">
                <h2>{t('chk.cash')}</h2>
                <p className="muted small">{t('chk.toleranceNote', { amount: moneyExact(rep.toleranceFils) })}</p>
              </header>
              {rep.shifts.length === 0 ? (
                <p className="muted">{t('chk.noShifts')}</p>
              ) : (
                <table className="table table-dense">
                  <thead><tr><th>{t('chk.closed')}</th><th>{t('chk.closedBy')}</th><th className="num">{t('chk.expected')}</th><th className="num">{t('chk.counted')}</th><th className="num">{t('chk.difference')}</th></tr></thead>
                  <tbody>
                    {rep.shifts.map((x) => (
                      <tr key={x.shiftId}>
                        <td className="nowrap">{when(x.closedAt)}</td>
                        <td>{x.closedBy}</td>
                        <td className="num">{moneyExact(x.expectedFils)}</td>
                        <td className="num">{moneyExact(x.countedFils)}</td>
                        <td className={Math.abs(x.differenceFils) > rep.toleranceFils ? 'num strong neg-soft' : 'num'}>{x.differenceFils === 0 ? '—' : signed(x.differenceFils)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="panel panel-wide span-all">
              <header className="panel-head"><h2>{t('chk.stock')}</h2></header>
              {rep.counts.length === 0 && rep.writeOffs.every((w) => w.units === 0) && rep.notRestocked.units === 0 ? (
                <p className="muted">{t('chk.noStock')}</p>
              ) : (
                <dl className="figures">
                  {rep.counts.map((c) => (
                    <div key={c.countId}>
                      <dt>{t('chk.countOn', { date: formatDay(dayOf(new Date(c.closedAt)), { language, digits }) })}{c.missingUnits || c.extraUnits ? `, ${t('chk.missingExtra', { missing: num(c.missingUnits), extra: num(c.extraUnits) })}` : ''}</dt>
                      <dd>{signed(c.extraFils - c.missingFils)}</dd>
                    </div>
                  ))}
                  {rep.writeOffs.filter((w) => w.units !== 0).map((w) => (
                    <div key={w.reason}>
                      <dt>{t(`reason.${w.reason}` as MessageKey)} ({num(Math.abs(w.units))})</dt>
                      <dd>{signed(w.valueFils)}</dd>
                    </div>
                  ))}
                  {rep.notRestocked.units > 0 && (
                    <div>
                      <dt>{t('chk.k.not_restocked')} ({num(rep.notRestocked.units)})</dt>
                      <dd>{signed(-rep.notRestocked.valueFils)}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </div>

          {rep.staff.length > 0 && (
            <div className="panel panel-wide panel-flush">
              <header className="panel-head panel-pad"><h2>{t('chk.staff')}</h2></header>
              <div className="table-wrap">
                <table className="table table-dense">
                  <thead>
                    <tr>
                      <th>{t('rpt.rep')}</th><th className="num">{t('rpt.salesCount')}</th><th className="num">{t('chk.voids')}</th>
                      <th className="num">{t('rpt.refunds')}</th><th className="num">{t('rpt.discounts')}</th><th className="num">{t('chk.noSales')}</th><th className="num">{t('chk.cashDiff')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rep.staff.map((x) => (
                      <tr key={x.userId}>
                        <td className="strong">{x.name}</td>
                        <td className="num">{num(x.salesCount)}</td>
                        <td className="num">{x.voids ? num(x.voids) : '—'}</td>
                        <td className="num">{x.refundsCount ? `${moneyExact(x.refundsFils)} (${num(x.refundsCount)})` : '—'}</td>
                        <td className="num">{x.discountFils ? moneyExact(x.discountFils) : '—'}</td>
                        <td className="num">{x.noSales ? num(x.noSales) : '—'}</td>
                        <td className={x.cashDifferenceFils < 0 ? 'num neg-soft' : 'num'}>{x.cashDifferenceFils ? signed(x.cashDifferenceFils) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {reviewing && (
        <ReviewDialog
          flag={reviewing}
          range={range}
          title={flagText(reviewing, ctx).title}
          onClose={() => setReviewing(null)}
          onDone={() => {
            setReviewing(null);
            setTick((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function ReviewDialog({ flag, range, title, onClose, onDone }: { flag: Flag; range: DateRange; title: string; onClose(): void; onDone(): void }) {
  const { t, run, toast } = useApp();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await run('checks.review', { kind: flag.kind, refId: flag.refId, note, range });
      toast(t('chk.marked'), 'success');
      onDone();
    } catch (e) {
      // Already marked (from another till): close and show the list as it is now.
      if (e instanceof ApiError && (e.shape.code === 'conflict' || e.shape.code === 'not_found')) onDone();
      else setBusy(false);
    }
  };
  return (
    <Modal
      title={t('chk.markChecked')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{t('chk.markChecked')}</button></>}
    >
      <p className="strong">{title}</p>
      <Field label={`${t('chk.whatFound')} (${t('common.optional')})`} hint={t('chk.whatFoundHint')}>
        <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}
