import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ItemsSold, ReceiptList, SoldRow } from '../../../shared/history.ts';
import { PAYMENT_METHODS, type PaymentMethod, type Receipt } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Modal } from '../../components/Modal.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { ReceiptActions, ReceiptView } from '../sell/ReceiptDialog.tsx';
import { requestReturn } from '../sell/returnRequest.ts';
import { localName } from '../inventory/names.ts';
import { ExportButtons, useExport } from './Export.tsx';
import { PeriodBar, type Period } from './Period.tsx';

const methodKey = (m: string) => `pay.method.${m}` as MessageKey;

// ---------------------------------------------------------------- receipts

/** Every receipt for a day (or any dates), with totals at the top; click one to see it in full. */
export function ReceiptsView({ period }: { period: Period }) {
  const { t, run, num, money, moneyExact, language } = useApp();
  const [data, setData] = useState<ReceiptList | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState<number | null>(null);
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [askAll, setAskAll] = useState(false);
  const closeReceipt = useCallback(() => setOpen(null), []);
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  const multiDay = period.range.from !== period.range.to;

  useEffect(() => {
    let live = true;
    const id = window.setTimeout(() => {
      run('history.receipts', { range: period.range, search: search.trim(), userId, method, all: askAll }, { quiet: !askAll }).then(
        (r) => live && (setData(r), setFailed(false)),
        () => live && (askAll ? setAskAll(false) : setFailed(true)),
      );
    }, search ? 250 : 0);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [run, period.range, search, userId, method, askAll]);

  const time = (iso: string) => num(new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
  const day = (iso: string) => num(new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }));

  return (
    <div className="history">
      <PeriodBar period={period} />
      {failed && <p className="muted empty">{t('rpt.couldNotLoad')}</p>}
      {data && (
        <>
          {!data.all && (
            <p className="muted small inline-field">
              {t('hs.onlyMine')}
              <button type="button" className="link-btn" onClick={() => setAskAll(true)}>{t('hs.showAll')}</button>
            </p>
          )}
          {data.truncated && <p className="callout">{t('hs.truncated')}</p>}
          <div className="kpi-row">
            <div className="kpi kpi-hero">
              <span className="stat-label">{t('rpt.netSales')}</span>
              <strong className="kpi-value">{moneyExact(data.totals.netFils)}</strong>
              {data.totals.refundsFils > 0 && <span className="kpi-sub">{t('rpt.afterReturns', { amount: moneyExact(data.totals.refundsFils) })}</span>}
            </div>
            <div className="kpi">
              <span className="stat-label">{t('hs.receipts')}</span>
              <strong className="kpi-value">{num(data.totals.receipts)}</strong>
              {data.totals.voided > 0 && <span className="kpi-sub">{t('hs.voidedN', { n: num(data.totals.voided) })}</span>}
            </div>
            <div className="kpi">
              <span className="stat-label">{t('hs.totalSales')}</span>
              <strong className="kpi-value">{moneyExact(data.totals.salesFils)}</strong>
            </div>
            <div className="kpi">
              <span className="stat-label">{t('hs.byMethod')}</span>
              <span className="kpi-list">
                {data.totals.byMethod.length === 0 ? '—' : data.totals.byMethod.map((m) => (
                  <span key={m.method}>{t(methodKey(m.method))}: <strong>{money(m.salesFils)}</strong></span>
                ))}
              </span>
            </div>
          </div>

          <div className="toolbar">
            <div className="search">
              <Icon name="search" size={18} />
              <input className="input" type="search" value={search} placeholder={t('hs.searchReceipts')} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {data.all && (
              <select className="input input-auto" value={userId ?? ''} onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : null)} aria-label={t('hs.person')}>
                <option value="">{t('hs.everyone')}</option>
                {data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            <select className="input input-auto" value={method ?? ''} onChange={(e) => setMethod((e.target.value || null) as PaymentMethod | null)} aria-label={t('exp.method')}>
              <option value="">{t('hs.allMethods')}</option>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(methodKey(m))}</option>)}
            </select>
          </div>

          <div className="panel panel-wide panel-flush">
            {data.rows.length === 0 ? (
              <p className="muted empty pad">{search || userId || method ? t('hs.noMatch') : t('hs.noReceipts')}</p>
            ) : (
              <table className="table table-click">
                <thead>
                  <tr>
                    <th>{t('hs.receiptNo')}</th><th>{multiDay ? t('hs.dateTime') : t('hs.time')}</th><th>{t('hs.cashier')}</th><th>{t('pos.soldBy')}</th>
                    <th className="num">{t('hs.items')}</th><th>{t('hs.paidBy')}</th><th className="num">{t('pos.total')}</th><th>{t('hs.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id} className={r.status === 'voided' ? 'row-dim' : ''} onClick={() => setOpen(r.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(r.id)}>
                      <td className="strong mono">#{num(r.receiptNo)}</td>
                      <td className="nowrap">{multiDay ? `${day(r.createdAt)} · ` : ''}{time(r.createdAt)}</td>
                      <td>{r.cashierName}</td>
                      <td>{r.repName}{r.customerName ? <span className="muted small block">{r.customerName}</span> : null}</td>
                      <td className="num">{num(r.itemsCount)}</td>
                      <td>{r.methods.map((m) => t(methodKey(m))).join(' + ')}</td>
                      <td className="num strong">{money(r.totalFils)}</td>
                      <td>
                        {r.status === 'voided' ? (
                          <span className="pill pill-warn">{t('hs.voided')}</span>
                        ) : r.returned === 'full' ? (
                          <span className="pill">{t('hs.returnedAll')}</span>
                        ) : r.returned === 'partial' ? (
                          <span className="pill">{t('hs.returnedSome', { amount: money(r.returnedFils) })}</span>
                        ) : (
                          <span className="pill pill-ok">{t('hs.completed')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
      {open !== null && <ReceiptModal saleId={open} onClose={closeReceipt} />}
    </div>
  );
}

function ReceiptModal({ saleId, onClose }: { saleId: number; onClose(): void }) {
  const { t, run, money, num, language } = useApp();
  const [data, setData] = useState<{ receipt: Receipt; refunds: { refundNo: number; createdAt: string; totalFils: number; method: string; userName: string }[] } | null>(null);
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  useEffect(() => {
    run('history.receipt', { saleId }).then(setData, onClose);
  }, [run, saleId, onClose]);
  const r = data?.receipt;
  const returnable = r && r.status === 'completed' && r.returnDaysLeft > 0 && r.lines.some((l) => l.qty > l.returnedQty);
  return (
    <Modal
      title={r ? t('rcpt.no', { no: num(r.receiptNo) }) : t('common.loading')}
      size="md"
      onClose={onClose}
      footer={
        <>
          <span className="foot-start">{r && r.status === 'completed' && <ReceiptActions saleId={r.id} />}</span>
          {returnable && (
            <button type="button" className="btn" onClick={() => { requestReturn(r.receiptNo); onClose(); }}>{t('hs.returnItems')}</button>
          )}
          <button type="button" className="btn btn-primary" onClick={onClose}>{t('common.close')}</button>
        </>
      }
    >
      {!r ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <>
          {r.status === 'voided' && <p className="callout callout-warn">{t('hs.voidedNote')}</p>}
          <ReceiptView receipt={r} />
          {r.lines.some((l) => l.returnedQty > 0) && (
            <p className="muted small">{t('hs.linesReturned', { n: num(r.lines.reduce((a, l) => a + l.returnedQty, 0)) })}</p>
          )}
          {data.refunds.length > 0 && (
            <section className="detail-section">
              <h3 className="sub-heading">{t('hs.returns')}</h3>
              <table className="table table-dense">
                <tbody>
                  {data.refunds.map((f) => (
                    <tr key={f.refundNo}>
                      <td>#{num(f.refundNo)}</td>
                      <td className="muted">{num(new Date(f.createdAt).toLocaleString(locale))}</td>
                      <td>{t(methodKey(f.method))}</td>
                      <td>{f.userName}</td>
                      <td className="num strong">−{money(f.totalFils)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- items sold

type SortKey = 'name' | 'soldQty' | 'returnedQty' | 'netQty' | 'salesFils' | 'avgPriceFils' | 'profitFils';

/** Every item sold in a period, not just the best sellers. */
export function ItemsSoldView({ period, canExport }: { period: Period; canExport: boolean }) {
  const { t, run, num, money, moneyExact, language } = useApp();
  const [data, setData] = useState<ItemsSold | null>(null);
  const [failed, setFailed] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [sort, setSort] = useState<{ by: SortKey; desc: boolean }>({ by: 'netQty', desc: true });
  const exporter = useExport('items', period.range, { grouped, search: search.trim(), categoryId });

  useEffect(() => {
    let live = true;
    run('history.itemsSold', { range: period.range, grouped }, { quiet: true }).then(
      (r) => live && (setData(r), setFailed(false)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [run, period.range, grouped]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const list = data.rows.filter((r) => (!categoryId || r.categoryId === categoryId) && (!q || `${r.nameEn} ${r.nameAr} ${r.barcode}`.toLowerCase().includes(q)));
    const val = (r: SoldRow) => (sort.by === 'name' ? localName(r, language).toLowerCase() : (r[sort.by] ?? 0));
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = typeof x === 'string' ? x.localeCompare(y as string, language) : (x as number) - (y as number);
      return sort.desc ? -c : c;
    });
  }, [data, search, categoryId, sort, language]);

  const sum = (f: (r: SoldRow) => number) => rows.reduce((a, r) => a + f(r), 0);
  const profit = data?.totals.profitFils !== null && data?.totals.profitFils !== undefined;
  const head = (by: SortKey, label: string, numeric = true) => (
    <th className={numeric ? 'num' : ''} aria-sort={sort.by === by ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="th-sort" onClick={() => setSort((s) => (s.by === by ? { by, desc: !s.desc } : { by, desc: by !== 'name' }))}>
        {label}{sort.by === by && <span aria-hidden="true">{sort.desc ? ' ▾' : ' ▴'}</span>}
      </button>
    </th>
  );
  const catName = (id: number) => {
    const c = data?.categories.find((x) => x.id === id);
    return c ? (language === 'ar' ? c.nameAr || c.nameEn : c.nameEn || c.nameAr) : '';
  };

  return (
    <div className="history">
      <PeriodBar period={period}>{canExport && <ExportButtons onExport={exporter.go} busy={exporter.busy} />}</PeriodBar>
      {failed && <p className="muted empty">{t('rpt.couldNotLoad')}</p>}
      {data && (
        <>
          <div className="kpi-row">
            <div className="kpi kpi-hero">
              <span className="stat-label">{t('hs.piecesSold')}</span>
              <strong className="kpi-value">{num(sum((r) => r.netQty))}</strong>
              {sum((r) => r.returnedQty) > 0 && <span className="kpi-sub">{t('hs.afterReturned', { n: num(sum((r) => r.returnedQty)) })}</span>}
            </div>
            <div className="kpi">
              <span className="stat-label">{t('hs.sales')}</span>
              <strong className="kpi-value">{moneyExact(sum((r) => r.salesFils))}</strong>
            </div>
            {profit && (
              <div className="kpi">
                <span className="stat-label">{t('rpt.profit')}</span>
                <strong className="kpi-value">{moneyExact(sum((r) => r.profitFils ?? 0))}</strong>
              </div>
            )}
            <div className="kpi">
              <span className="stat-label">{grouped ? t('hs.itemsN') : t('hs.sizesN')}</span>
              <strong className="kpi-value">{num(rows.length)}</strong>
            </div>
          </div>

          <div className="toolbar">
            <div className="search">
              <Icon name="search" size={18} />
              <input className="input" type="search" value={search} placeholder={t('hs.searchItems')} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {data.categories.length > 0 && (
              <select className="input input-auto" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)} aria-label={t('inv.category')}>
                <option value="">{t('lbl.allCategories')}</option>
                {data.categories.map((c) => <option key={c.id} value={c.id}>{catName(c.id)}</option>)}
              </select>
            )}
            <div className="segmented">
              <button type="button" className={grouped ? '' : 'on'} onClick={() => setGrouped(false)}>{t('hs.eachSize')}</button>
              <button type="button" className={grouped ? 'on' : ''} onClick={() => setGrouped(true)}>{t('hs.byItem')}</button>
            </div>
          </div>

          <div className="panel panel-wide panel-flush">
            {rows.length === 0 ? (
              <p className="muted empty pad">{data.rows.length ? t('hs.noMatch') : t('hs.nothingSold')}</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    {head('name', t('inv.item'), false)}
                    {!grouped && <th>{t('inv.size')} · {t('inv.color')}</th>}
                    {!grouped && <th>{t('inv.barcode')}</th>}
                    {head('soldQty', t('hs.sold'))}
                    {head('returnedQty', t('hs.returned'))}
                    {head('netQty', t('hs.net'))}
                    {head('salesFils', t('hs.sales'))}
                    {head('avgPriceFils', t('hs.avgPrice'))}
                    {profit && <th className="num">{t('rpt.cost')}</th>}
                    {profit && head('profitFils', t('rpt.profit'))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <span className="strong">{localName(r, language)}</span>
                        {r.categoryId !== null && catName(r.categoryId) && <span className="muted small block">{catName(r.categoryId)}</span>}
                      </td>
                      {!grouped && <td>{[r.size, r.color].filter(Boolean).join(' · ') || '—'}</td>}
                      {!grouped && <td className="mono muted">{r.barcode}</td>}
                      <td className="num">{num(r.soldQty)}</td>
                      <td className="num muted">{r.returnedQty ? num(r.returnedQty) : '—'}</td>
                      <td className="num strong">{num(r.netQty)}</td>
                      <td className="num">{money(r.salesFils)}</td>
                      <td className="num muted">{money(r.avgPriceFils)}</td>
                      {profit && <td className="num muted">{money(r.costFils ?? 0)}</td>}
                      {profit && <td className={(r.profitFils ?? 0) < 0 ? 'num neg' : 'num'}>{money(r.profitFils ?? 0)}</td>}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="strong" colSpan={grouped ? 1 : 3}>{t('rpt.total')}</td>
                    <td className="num strong">{num(sum((r) => r.soldQty))}</td>
                    <td className="num strong">{num(sum((r) => r.returnedQty))}</td>
                    <td className="num strong">{num(sum((r) => r.netQty))}</td>
                    <td className="num strong">{money(sum((r) => r.salesFils))}</td>
                    <td />
                    {profit && <td className="num strong">{money(sum((r) => r.costFils ?? 0))}</td>}
                    {profit && <td className="num strong">{money(sum((r) => r.profitFils ?? 0))}</td>}
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
          <p className="muted small">{t('hs.itemsNote')}</p>
        </>
      )}
    </div>
  );
}
