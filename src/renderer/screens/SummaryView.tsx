import { useEffect, useMemo, useState } from 'react';
import type { SummaryViewData } from '../../shared/reports.ts';
import { axisLabel, formatDay, formatMonthName } from '../../shared/reportDoc.ts';
import { localizeDigits } from '../../shared/money.ts';
import { useApp } from '../AppContext.tsx';
import { Icon } from '../components/Icon.tsx';
import { StoreMark } from './Login.tsx';
import { BarChart, type Bar } from './reports/BarChart.tsx';
import { PeriodBar, usePeriod } from './reports/Period.tsx';

/**
 * What the hidden summary account sees, and all it can reach: sales and expenses for a period.
 * The figures arrive already reduced from the main process; nothing here can be printed or saved.
 */
export function SummaryView() {
  const { t, run, setStatus, language, setLanguage, moneyExact, status } = useApp();
  const period = usePeriod('this_month');
  const [data, setData] = useState<SummaryViewData | null>(null);
  const [failed, setFailed] = useState(false);
  const digits = status.settings.region.digits;
  const rtl = language === 'ar';
  const ctx = { language, digits } as const;

  useEffect(() => {
    let live = true;
    setFailed(false);
    run('summary.view', { range: period.range }, { quiet: true }).then(
      (d) => live && setData(d),
      () => live && (setData(null), setFailed(true)),
    );
    return () => {
      live = false;
    };
  }, [run, period.range]);

  const bars: Bar[] = useMemo(() => {
    if (!data) return [];
    const byDay = data.granularity === 'day';
    return data.series.map((p) => ({
      key: p.key,
      tick: byDay ? localizeDigits(String(Number(p.key.slice(8))), digits) : formatMonthName(p.key, ctx),
      value: p.netFils,
      tip: [formatDay(byDay ? p.key : `${p.key}-00`, ctx, byDay), moneyExact(p.netFils)],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, language, digits]);

  const name = (x: { nameEn: string; nameAr: string }) => (language === 'ar' ? x.nameAr || x.nameEn : x.nameEn || x.nameAr);

  return (
    <div className="summary-shell" onContextMenu={(e) => e.preventDefault()}>
      <header className="summary-top">
        <StoreMark size="sm" />
        <div className="toolbar">
          <button type="button" className="btn btn-ghost" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
            <Icon name="globe" size={18} />
            {t('nav.switchLanguage')}
          </button>
          <button type="button" className="btn" onClick={async () => setStatus(await run('auth.logout', undefined))}>
            <Icon name="lock" size={18} />
            {t('sv.signOut')}
          </button>
        </div>
      </header>
      <main className="summary-main">
        <h1 className="page-title">{t('sv.title')}</h1>
        <PeriodBar period={period} />
        {failed && <p className="muted empty">{t('rpt.couldNotLoad')}</p>}
        {data && (
          <>
            <div className="kpi-row">
              <div className="kpi kpi-hero">
                <span className="stat-label">{t('rpt.netSales')}</span>
                <strong className="kpi-value">{moneyExact(data.netFils)}</strong>
                {data.refundsFils > 0 && <span className="kpi-sub">{t('rpt.afterReturns', { amount: moneyExact(data.refundsFils) })}</span>}
              </div>
              <div className="kpi">
                <span className="stat-label">{t('rpt.expenses')}</span>
                <strong className="kpi-value">{moneyExact(data.expensesFils)}</strong>
              </div>
              <div className="kpi">
                <span className="stat-label">{t('sv.left')}</span>
                <strong className={data.netFils - data.expensesFils < 0 ? 'kpi-value neg' : 'kpi-value'}>{moneyExact(data.netFils - data.expensesFils)}</strong>
              </div>
            </div>
            {bars.length > 1 && data.netFils !== 0 && (
              <div className="panel panel-wide">
                <header className="panel-head"><h2>{data.granularity === 'day' ? t('rpt.byDay') : t('rpt.byMonth')}</h2></header>
                <BarChart bars={bars} rtl={rtl} label={t('rpt.chartLabel')} formatAxis={(f, step) => axisLabel(f, step, digits)} />
              </div>
            )}
            {data.expenses.length > 0 && (
              <div className="panel">
                <header className="panel-head"><h2>{t('rpt.expenses')}</h2></header>
                <table className="table table-dense">
                  <tbody>
                    {data.expenses.map((e) => (
                      <tr key={`${e.nameEn}|${e.nameAr}`}>
                        <td><span className="item-cell"><Icon name={`x_${e.icon}`} size={18} />{name(e)}</span></td>
                        <td className="num strong">{moneyExact(e.amountFils)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
