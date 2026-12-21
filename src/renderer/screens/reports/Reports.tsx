import { useEffect, useMemo, useState } from 'react';
import type { ReportAccessInfo } from '../../../shared/api.ts';
import type { SalesReport, StockValueReport } from '../../../shared/reports.ts';
import { axisLabel, formatDay, formatMonthName } from '../../../shared/reportDoc.ts';
import { localizeDigits } from '../../../shared/money.ts';
import { useApp } from '../../AppContext.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { BarChart, type Bar } from './BarChart.tsx';
import { PeriodBar, usePeriod, type Period } from './Period.tsx';
import { ChecksView } from './ChecksView.tsx';
import { ItemsSoldView, ReceiptsView } from './History.tsx';
import { ExportButtons, useExport } from './Export.tsx';
import { ClothingGlyph } from '../../components/ClothingGlyph.tsx';
import { Icon } from '../../components/Icon.tsx';

type Tab = 'sales' | 'receipts' | 'items' | 'checks' | 'stock';

export function Reports() {
  const { t, run } = useApp();
  const [access, setAccess] = useState<ReportAccessInfo | null>(null);
  const [tab, setTab] = useState<Tab>('sales');
  const period = usePeriod('today');

  useEffect(() => {
    run('report.access', undefined).then(
      (a) => {
        setAccess(a);
        if (a.sales === 'denied') setTab('receipts');
      },
      () => setAccess({ sales: 'denied', profit: 'denied', byRep: 'denied', stock: 'denied', export: 'denied', checks: 'denied', items: 'denied' }),
    );
  }, [run]);

  if (!access) return <section className="page"><p className="muted">{t('common.loading')}</p></section>;
  const tabs: { id: Tab; label: MessageKey }[] = [];
  if (access.sales !== 'denied') tabs.push({ id: 'sales', label: 'rpt.tabSales' });
  // Everyone can see receipts: all of them, or the ones they made.
  tabs.push({ id: 'receipts', label: 'hs.receiptsTab' });
  if (access.sales !== 'denied') tabs.push({ id: 'items', label: 'hs.itemsTab' });
  if (access.checks !== 'denied') tabs.push({ id: 'checks', label: 'chk.tab' });
  if (access.stock !== 'denied') tabs.push({ id: 'stock', label: 'rpt.stockValue' });

  return (
    <section className="page page-reports">
      <header className="page-head">
        <h1 className="page-title">{t('nav.reports')}</h1>
        {tabs.length > 1 && (
          <nav className="tabs" aria-label={t('nav.reports')}>
            {tabs.map((x) => (
              <button key={x.id} type="button" className={x.id === tab ? 'tab on' : 'tab'} aria-current={x.id === tab ? 'page' : undefined} onClick={() => setTab(x.id)}>
                {t(x.label)}
              </button>
            ))}
          </nav>
        )}
      </header>
      {tabs.length === 0 && <p className="muted empty">{t('rpt.noAccess')}</p>}
      {tab === 'sales' && access.sales !== 'denied' && <SalesView canExport={access.export !== 'denied'} period={period} />}
      {tab === 'receipts' && <ReceiptsView period={period} />}
      {tab === 'items' && access.sales !== 'denied' && <ItemsSoldView period={period} canExport={access.export !== 'denied'} />}
      {tab === 'checks' && access.checks !== 'denied' && <ChecksView canExport={access.export !== 'denied'} period={period} />}
      {tab === 'stock' && access.stock !== 'denied' && <StockView canExport={access.export !== 'denied'} />}
    </section>
  );
}

function SalesView({ canExport, period }: { canExport: boolean; period: Period }) {
  const { t, run, status, language, moneyExact, num } = useApp();
  const digits = status.settings.region.digits;
  const { preset, range } = period;
  const [report, setReport] = useState<SalesReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const exporter = useExport('sales', range);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(false);
    run('report.sales', { range }).then(
      (r) => live && (setReport(r), setLoading(false)),
      // Never leave the last period's figures on screen under a new period's name.
      () => live && (setReport(null), setFailed(true), setLoading(false)),
    );
    return () => {
      live = false;
    };
  }, [run, range]);

  const s = report?.summary;
  const profit = s?.grossProfitFils !== null && s?.grossProfitFils !== undefined;
  const rtl = language === 'ar';
  const ctx = { language, digits } as const;
  const pct = (bp: number) => localizeDigits(`${(bp / 100).toFixed(1)}%`, digits);
  /** Axis labels in whole currency units, with decimals when the gridlines are closer than one unit. */
  const compact = (fils: number, step: number) => axisLabel(fils, step, digits);

  const bars: Bar[] = useMemo(() => {
    if (!report) return [];
    const byDay = report.granularity === 'day';
    return report.series.map((p) => {
      const tip = [
        formatDay(byDay ? p.key : `${p.key}-00`, ctx, byDay),
        `${t('rpt.netSales')}: ${moneyExact(p.netFils)}`,
        `${t('rpt.salesCount')}: ${num(p.salesCount)}`,
      ];
      if (p.profitFils !== null) tip.push(`${t('rpt.profit')}: ${moneyExact(p.profitFils)}`);
      const tick = byDay ? localizeDigits(String(Number(p.key.slice(8))), digits) : formatMonthName(p.key, ctx);
      return { key: p.key, tick, value: p.netFils, tip };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, language, digits]);

  const hourBars: Bar[] = useMemo(() => {
    if (!report) return [];
    const active = report.hours.filter((h) => h.salesFils !== 0);
    if (!active.length) return [];
    const lo = Math.min(...active.map((h) => h.hour));
    const hi = Math.max(...active.map((h) => h.hour));
    return report.hours.slice(lo, hi + 1).map((h) => ({
      key: String(h.hour),
      tick: localizeDigits(String(h.hour), digits),
      value: h.salesFils,
      tip: [`${localizeDigits(String(h.hour).padStart(2, '0'), digits)}:00–${localizeDigits(String(h.hour + 1).padStart(2, '0'), digits)}:00`, `${t('rpt.salesCount')}: ${num(h.salesCount)}`, moneyExact(h.salesFils)],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, language, digits]);

  const name = (x: { nameEn: string; nameAr: string }) => (language === 'ar' ? x.nameAr || x.nameEn : x.nameEn || x.nameAr) || t('rpt.uncategorized');
  const empty = s && s.salesFils === 0 && s.refundsFils === 0 && s.salesCount === 0;

  return (
    <div className="report-page">
      <PeriodBar period={period}>
        {canExport && <ExportButtons onExport={(f) => void exporter.go(f)} busy={exporter.busy || loading || failed || !report} />}
      </PeriodBar>

      {failed && <p className="muted empty">{t('rpt.couldNotLoad')}</p>}
      {report && s && (
        <div className={loading ? 'report-body is-loading' : 'report-body'} aria-busy={loading}>
          <div className="kpi-row">
            <div className="kpi kpi-hero">
              <span className="stat-label">{t('rpt.netSales')}</span>
              <strong className="kpi-value">{moneyExact(s.netFils)}</strong>
              {s.refundsFils > 0 && <span className="kpi-sub">{t('rpt.afterReturns', { amount: moneyExact(s.refundsFils) })}</span>}
            </div>
            <div className="kpi">
              <span className="stat-label">{t('rpt.salesCount')}</span>
              <strong className="kpi-value">{num(s.salesCount)}</strong>
              <span className="kpi-sub">{t('rpt.itemsCount', { n: num(s.itemsSold) })}</span>
            </div>
            <div className="kpi">
              <span className="stat-label">{t('rpt.avgSale')}</span>
              <strong className="kpi-value">{moneyExact(s.avgSaleFils)}</strong>
            </div>
            {profit && (
              <>
                <div className="kpi">
                  <span className="stat-label">{t('rpt.grossProfit')}</span>
                  <strong className="kpi-value">{moneyExact(s.grossProfitFils!)}</strong>
                  {s.marginBp !== null && <span className="kpi-sub">{t('rpt.marginOf', { pct: pct(s.marginBp) })}</span>}
                </div>
                <div className="kpi">
                  <span className="stat-label">{t('rpt.expenses')}</span>
                  <strong className="kpi-value">{moneyExact(s.expensesFils ?? 0)}</strong>
                </div>
                <div className="kpi">
                  <span className="stat-label">{t('rpt.netProfit')}</span>
                  <strong className={(s.netProfitFils ?? 0) < 0 ? 'kpi-value neg' : 'kpi-value'}>{moneyExact(s.netProfitFils ?? 0)}</strong>
                </div>
              </>
            )}
          </div>

          {empty ? (
            <p className="muted empty">{t('rpt.noSales')}</p>
          ) : (
            <>
              {bars.length > 1 && (
                <div className="panel panel-wide">
                  <header className="panel-head"><h2>{report.granularity === 'day' ? t('rpt.byDay') : t('rpt.byMonth')}</h2></header>
                  <BarChart bars={bars} rtl={rtl} label={t('rpt.chartLabel')} formatAxis={compact} />
                </div>
              )}

              <div className="report-grid">
                <div className="panel panel-wide">
                  <header className="panel-head"><h2>{t('rpt.byMethod')}</h2></header>
                  <table className="table table-dense">
                    <thead><tr><th>{t('rpt.method')}</th><th className="num">{t('rpt.received')}</th><th className="num">{t('rpt.returned')}</th><th className="num">{t('rpt.net')}</th></tr></thead>
                    <tbody>
                      {report.byMethod.map((m) => (
                        <tr key={m.method}>
                          <td>{t(`pay.method.${m.method}` as MessageKey)}</td>
                          <td className="num">{moneyExact(m.salesFils)}</td>
                          <td className="num">{m.refundsFils ? moneyExact(m.refundsFils) : '—'}</td>
                          <td className="num strong">{moneyExact(m.salesFils - m.refundsFils)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {report.byMethod.some((m) => m.method === 'credit') && <p className="field-hint">{t('rpt.creditHint')}</p>}
                </div>

                <div className="panel panel-wide">
                  <header className="panel-head"><h2>{t('rpt.details')}</h2></header>
                  <dl className="figures">
                    <div><dt>{t('rpt.gross')}</dt><dd>{moneyExact(s.grossFils)}</dd></div>
                    <div><dt>{t('rpt.discounts')}</dt><dd>{moneyExact(s.discountFils)}</dd></div>
                    <div><dt>{t('rpt.paidSales')}</dt><dd>{moneyExact(s.salesFils)}</dd></div>
                    <div><dt>{t('rpt.refundsN', { n: num(s.refundsCount) })}</dt><dd>{moneyExact(s.refundsFils)}</dd></div>
                    <div><dt>{t('rpt.voided')}</dt><dd>{num(s.voidedCount)}</dd></div>
                    {(s.taxFils !== 0 || report.taxRateBp > 0) && (
                      <>
                        <div><dt>{t('rpt.tax')}</dt><dd>{moneyExact(s.taxFils)}</dd></div>
                        <div><dt>{t('rpt.netOfTax')}</dt><dd>{moneyExact(s.netFils - s.taxFils)}</dd></div>
                      </>
                    )}
                    {profit && <div><dt>{t('rpt.cost')}</dt><dd>{moneyExact(s.costFils ?? 0)}</dd></div>}
                  </dl>
                  {report.taxRateBp === 0 && (preset === 'this_quarter' || preset === 'last_quarter') && <p className="field-hint">{t('rpt.taxHint')}</p>}
                  {profit && s.quickSalesFils > 0 && <p className="field-hint">{t('rpt.quickNote', { amount: moneyExact(s.quickSalesFils) })}</p>}
                </div>

                {hourBars.length > 1 && (
                  <div className="panel panel-wide">
                    <header className="panel-head"><h2>{t('rpt.hours')}</h2><p className="muted small">{t('rpt.hoursHelp')}</p></header>
                    <BarChart bars={hourBars} rtl={rtl} height={170} label={t('rpt.hours')} formatAxis={compact} maxTicks={24} />
                  </div>
                )}

                {report.byRep && report.byRep.length > 0 && (
                  <div className="panel panel-wide">
                    <header className="panel-head"><h2>{t('rpt.byRep')}</h2></header>
                    <table className="table table-dense">
                      <thead><tr><th>{t('rpt.rep')}</th><th className="num">{t('rpt.salesCount')}</th><th className="num">{t('rpt.avgSale')}</th><th className="num">{t('rpt.netSales')}</th></tr></thead>
                      <tbody>
                        {report.byRep.map((r) => (
                          <tr key={r.userId}>
                            <td className="strong">{r.name}</td>
                            <td className="num">{num(r.salesCount)}</td>
                            <td className="num">{moneyExact(r.avgSaleFils)}</td>
                            <td className="num strong">{moneyExact(r.netFils)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {report.byCategory.length > 0 && (
                  <div className="panel panel-wide">
                    <header className="panel-head"><h2>{t('rpt.byCategory')}</h2></header>
                    <table className="table table-dense">
                      <thead><tr><th>{t('rpt.category')}</th><th className="num">{t('rpt.qty')}</th><th className="num">{t('rpt.netSales')}</th>{profit && <th className="num">{t('rpt.profit')}</th>}</tr></thead>
                      <tbody>
                        {report.byCategory.map((c) => (
                          <tr key={String(c.categoryId)}>
                            <td><span className="item-cell">{c.icon ? <ClothingGlyph iconKey={c.icon} size={20} /> : <Icon name="sell" size={18} />}{name(c)}</span></td>
                            <td className="num">{num(c.qty)}</td>
                            <td className="num strong">{moneyExact(c.netFils)}</td>
                            {profit && <td className="num">{moneyExact(c.profitFils ?? 0)}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {report.expenses && report.expenses.length > 0 && (
                  <div className="panel panel-wide">
                    <header className="panel-head"><h2>{t('rpt.expensesByCat')}</h2></header>
                    <table className="table table-dense">
                      <tbody>
                        {report.expenses.map((e) => (
                          <tr key={e.categoryId}>
                            <td><span className="item-cell"><Icon name={`x_${e.icon}`} size={18} />{name(e)}</span></td>
                            <td className="num muted">{num(e.count)}×</td>
                            <td className="num strong">{moneyExact(e.amountFils)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {report.topItems.length > 0 && (
                <div className="panel panel-wide panel-flush">
                  <header className="panel-head panel-pad"><h2>{t('rpt.topItems')}</h2></header>
                  <div className="table-wrap">
                    <table className="table table-dense">
                      <thead>
                        <tr><th>{t('rpt.item')}</th><th>{t('rpt.size')}</th><th>{t('rpt.color')}</th><th className="num">{t('rpt.qty')}</th><th className="num">{t('rpt.netSales')}</th>{profit && <th className="num">{t('rpt.profit')}</th>}</tr>
                      </thead>
                      <tbody>
                        {report.topItems.map((i, k) => (
                          <tr key={`${i.barcode}-${k}`}>
                            <td className="strong">{language === 'ar' ? i.nameAr || i.nameEn : i.nameEn || i.nameAr}</td>
                            <td>{i.size}</td>
                            <td>{i.color}</td>
                            <td className="num">{num(i.qty)}</td>
                            <td className="num strong">{moneyExact(i.netFils)}</td>
                            {profit && <td className="num">{moneyExact(i.profitFils ?? 0)}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function StockView({ canExport }: { canExport: boolean }) {
  const { t, run, language, moneyExact, num } = useApp();
  const [rep, setRep] = useState<StockValueReport | null>(null);
  const [failed, setFailed] = useState(false);
  const exporter = useExport('stock');
  useEffect(() => {
    run('report.stock', {}).then(setRep, () => setFailed(true));
  }, [run]);
  if (failed) return <p className="muted empty">{t('rpt.couldNotLoad')}</p>;
  if (!rep) return <p className="muted">{t('common.loading')}</p>;
  const name = (x: { nameEn: string; nameAr: string }) => (language === 'ar' ? x.nameAr || x.nameEn : x.nameEn || x.nameAr) || t('rpt.uncategorized');
  return (
    <div className="report-page">
      <div className="range-row">
        <p className="muted">{t('rpt.stockHelp')}</p>
        <span className="toolbar-spacer" />
        {canExport && <ExportButtons onExport={(f) => void exporter.go(f)} busy={exporter.busy} />}
      </div>
      <div className="kpi-row">
        <div className="kpi kpi-hero"><span className="stat-label">{t('rpt.costValue')}</span><strong className="kpi-value">{moneyExact(rep.totals.costFils)}</strong></div>
        <div className="kpi"><span className="stat-label">{t('rpt.retailValue')}</span><strong className="kpi-value">{moneyExact(rep.totals.retailFils)}</strong></div>
        <div className="kpi"><span className="stat-label">{t('rpt.potential')}</span><strong className="kpi-value">{moneyExact(rep.totals.retailFils - rep.totals.costFils)}</strong></div>
        <div className="kpi"><span className="stat-label">{t('rpt.units')}</span><strong className="kpi-value">{num(rep.totals.units)}</strong><span className="kpi-sub">{t('rpt.itemsN', { n: num(rep.totals.items) })}</span></div>
      </div>
      {rep.totals.outsideUnits > 0 && (
        <div className="kpi-row">
          <div className="kpi"><span className="stat-label">{t('st.valueOutside')}</span><strong className="kpi-value">{moneyExact(rep.totals.outsideCostFils)}</strong><span className="kpi-sub">{t('st.unitsHeld', { n: num(rep.totals.outsideUnits) })}</span></div>
          <div className="kpi"><span className="stat-label">{t('st.retailOutside')}</span><strong className="kpi-value">{moneyExact(rep.totals.outsideRetailFils)}</strong></div>
          <div className="kpi"><span className="stat-label">{t('st.valueAll')}</span><strong className="kpi-value">{moneyExact(rep.totals.costFils + rep.totals.outsideCostFils)}</strong><span className="kpi-sub">{t('st.unitsAll', { n: num(rep.totals.units + rep.totals.outsideUnits) })}</span></div>
        </div>
      )}
      <div className="panel panel-wide panel-flush">
        <table className="table">
          <thead><tr><th>{t('rpt.category')}</th><th className="num">{t('rpt.items')}</th><th className="num">{t('rpt.units')}</th><th className="num">{t('rpt.costValue')}</th><th className="num">{t('rpt.retailValue')}</th>{rep.totals.outsideUnits > 0 && <><th className="num">{t('st.outsideUnits')}</th><th className="num">{t('st.valueOutside')}</th></>}</tr></thead>
          <tbody>
            {rep.rows.map((r) => (
              <tr key={String(r.categoryId)}>
                <td><span className="item-cell">{r.icon && <ClothingGlyph iconKey={r.icon} size={20} />}{name(r)}</span></td>
                <td className="num">{num(r.items)}</td>
                <td className="num">{num(r.units)}</td>
                <td className="num strong">{moneyExact(r.costFils)}</td>
                <td className="num">{moneyExact(r.retailFils)}</td>
                {rep.totals.outsideUnits > 0 && <><td className="num muted">{num(r.outsideUnits)}</td><td className="num muted">{moneyExact(r.outsideCostFils)}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rep.negativeCount > 0 && <p className="field-hint">{t('rpt.negativeNote', { n: num(rep.negativeCount) })}</p>}
    </div>
  );
}
