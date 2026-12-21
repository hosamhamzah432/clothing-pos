import { useEffect, useMemo, useState } from 'react';
import type { ItemDetails, ItemVariantStats } from '../../../shared/history.ts';
import type { StockRow } from '../../../shared/inventory.ts';
import { formatDay, formatMonthName } from '../../../shared/reportDoc.ts';
import { localizeDigits } from '../../../shared/money.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { BarChart, type Bar } from '../reports/BarChart.tsx';
import { HistoryDialog } from './ItemsTab.tsx';
import type { LabelRequest } from './LabelsTab.tsx';
import { localName } from './names.ts';

const BATCH_LABEL: Record<ItemDetails['batches'][number]['kind'], MessageKey> = {
  opening: 'reason.opening',
  receive: 'reason.receive',
  import: 'reason.import',
  from_storage: 'reason.from_storage',
  into_storage: 'reason.storage_add',
};

/** Everything about one item: where its stock came from, what it is worth, and how it has sold. */
export function ItemDetailsDialog({ productId, onClose, onEdit, onPrintLabels }: {
  productId: number;
  onClose(): void;
  onEdit?(): void;
  onPrintLabels?(req: LabelRequest): void;
}) {
  const { t, run, language, num, money, moneyExact, status } = useApp();
  const [d, setD] = useState<ItemDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [history, setHistory] = useState<StockRow | null>(null);
  const digits = status.settings.region.digits;
  const ctx = { language, digits } as const;
  const rtl = language === 'ar';

  useEffect(() => {
    run('inv.itemDetails', { productId }).then(setD, () => setFailed(true));
  }, [run, productId]);

  const asRow = (v: ItemVariantStats): StockRow => ({
    variantId: v.variantId, productId, categoryId: 0, nameEn: d?.nameEn ?? '', nameAr: d?.nameAr ?? '', type: '', brand: '',
    size: v.size, color: v.color, barcode: v.barcode, costFils: v.costFils, priceFils: v.priceFils,
    qtyOnHand: v.qtyOnHand, qtyOutside: v.qtyOutside, reorderLevel: 0, isActive: true,
  });

  const bars: Bar[] = useMemo(
    () =>
      (d?.monthly ?? []).map((m) => ({
        key: m.month,
        tick: formatMonthName(m.month, ctx),
        value: m.qty,
        tip: [formatDay(`${m.month}-00`, ctx), t('hs.pieces', { n: num(m.qty) })],
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d, language, digits],
  );

  const pct = (bp: number | null) => (bp === null ? '—' : `${num((bp / 100).toFixed(bp % 100 ? 1 : 0))}%`);
  const when = (iso: string | null) => (iso ? formatDay(dayLocal(iso), ctx) : '—');

  return (
    <Modal
      title={d ? localName(d, language) : t('common.loading')}
      size="xl"
      onClose={onClose}
      footer={
        <>
          <span className="foot-start">
            {d && onPrintLabels && d.variants.length > 0 && (
              <button type="button" className="btn" onClick={() => { onPrintLabels(d.variants.map((v) => ({ row: asRow(v), copies: Math.max(v.qtyOnHand, 1) }))); onClose(); }}>
                {t('hs.printLabels')}
              </button>
            )}
          </span>
          {onEdit && <button type="button" className="btn" onClick={onEdit}>{t('hs.edit')}</button>}
          <button type="button" className="btn btn-primary" onClick={onClose}>{t('common.close')}</button>
        </>
      }
    >
      {failed && <p className="form-error">{t('rpt.couldNotLoad')}</p>}
      {!d && !failed && <p className="muted">{t('common.loading')}</p>}
      {d && (
        <div className="item-details">
          <p className="muted">
            {[language === 'ar' ? d.categoryNameAr || d.categoryNameEn : d.categoryNameEn || d.categoryNameAr, t('hs.addedOn', { date: when(d.createdAt) })].filter(Boolean).join(' · ')}
          </p>

          <div className="kpi-row">
            <div className="kpi kpi-hero">
              <span className="stat-label">{t('hs.soldSince')}</span>
              <strong className="kpi-value">{num(d.sales.netQty)}</strong>
              <span className="kpi-sub">{d.sales.returnedQty > 0 ? t('hs.afterReturned', { n: num(d.sales.returnedQty) }) : t('hs.noReturns')}</span>
            </div>
            <div className="kpi">
              <span className="stat-label">{t('hs.salesValue')}</span>
              <strong className="kpi-value">{moneyExact(d.sales.salesFils)}</strong>
              <span className="kpi-sub">{t('hs.avgPriceIs', { amount: money(d.sales.avgPriceFils) })}</span>
            </div>
            {d.canSeeCost ? (
              <div className="kpi">
                <span className="stat-label">{t('rpt.profit')}</span>
                <strong className={d.sales.profitFils !== null && d.sales.profitFils < 0 ? 'kpi-value neg' : 'kpi-value'}>{moneyExact(d.sales.profitFils ?? 0)}</strong>
                <span className="kpi-sub">{t('hs.avgProfitIs', { amount: money(d.sales.avgProfitFils ?? 0), margin: pct(d.sales.marginBp) })}</span>
              </div>
            ) : (
              <div className="kpi">
                <span className="stat-label">{t('hs.avgDiscount')}</span>
                <strong className="kpi-value">{money(d.sales.avgDiscountFils)}</strong>
              </div>
            )}
            <div className="kpi">
              <span className="stat-label">{t('hs.stockNow')}</span>
              <strong className="kpi-value">{num(d.stock.shopUnits)}</strong>
              <span className="kpi-sub">{d.stock.outsideUnits > 0 ? t('hs.plusStorage', { n: num(d.stock.outsideUnits) }) : t('hs.inShop')}</span>
            </div>
          </div>

          <div className="detail-grid">
            <dl className="facts">
              {d.canSeeCost && <><dt>{t('hs.stockCost')}</dt><dd>{moneyExact(d.stock.costFils ?? 0)}</dd></>}
              <dt>{t('hs.stockRetail')}</dt><dd>{moneyExact(d.stock.retailFils)}</dd>
              {d.canSeeCost && <><dt>{t('hs.avgDiscount')}</dt><dd>{money(d.sales.avgDiscountFils)}</dd></>}
              <dt>{t('hs.sellThrough')}</dt><dd>{pct(d.sellThroughBp)}</dd>
            </dl>
            <dl className="facts">
              <dt>{t('hs.firstSale')}</dt><dd>{when(d.firstSaleAt)}</dd>
              <dt>{t('hs.lastSale')}</dt>
              <dd>{d.lastSaleAt ? `${when(d.lastSaleAt)} (${d.daysSinceLastSale === 0 ? t('hs.today') : t('hs.daysAgo', { n: num(d.daysSinceLastSale ?? 0) })})` : t('hs.neverSold')}</dd>
              <dt>{t('hs.last30')}</dt><dd>{t('hs.pieces', { n: num(d.last30Qty) })}</dd>
              <dt>{t('hs.daysLeft')}</dt><dd>{d.daysOfStock === null ? t('hs.noRecentSales') : t('hs.days', { n: num(d.daysOfStock) })}</dd>
            </dl>
          </div>

          {d.monthly.some((m) => m.qty !== 0) && (
            <section className="detail-section">
              <h3 className="sub-heading">{t('hs.perMonth')}</h3>
              <BarChart bars={bars} height={170} rtl={rtl} label={t('hs.perMonth')} formatAxis={(v) => localizeDigits(String(Math.round(v)), digits)} />
            </section>
          )}

          <section className="detail-section">
            <h3 className="sub-heading">{t('hs.sizes')}</h3>
            <table className="table table-dense">
              <thead>
                <tr>
                  <th>{t('inv.size')} · {t('inv.color')}</th><th>{t('inv.barcode')}</th><th className="num">{t('inv.price')}</th>
                  {d.canSeeCost && <th className="num">{t('inv.cost')}</th>}
                  <th className="num">{t('st.inShop')}</th><th className="num">{t('st.outside')}</th>
                  <th className="num">{t('hs.sold')}</th><th className="num">{t('hs.returned')}</th><th className="num">{t('hs.sales')}</th><th />
                </tr>
              </thead>
              <tbody>
                {[...d.variants].sort((a, b) => b.soldQty - b.returnedQty - (a.soldQty - a.returnedQty)).map((v) => (
                  <tr key={v.variantId}>
                    <td className="strong">{[v.size, v.color].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="mono muted">{v.barcode}</td>
                    <td className="num">{money(v.priceFils)}</td>
                    {d.canSeeCost && <td className="num muted">{money(v.costFils ?? 0)}</td>}
                    <td className="num">{num(v.qtyOnHand)}</td>
                    <td className="num muted">{v.qtyOutside ? num(v.qtyOutside) : '—'}</td>
                    <td className="num">{num(v.soldQty)}</td>
                    <td className="num muted">{v.returnedQty ? num(v.returnedQty) : '—'}</td>
                    <td className="num">{money(v.salesFils)}</td>
                    <td className="row-actions-cell"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistory(asRow(v))}>{t('inv.history')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="detail-section">
            <h3 className="sub-heading">{t('hs.batches')}</h3>
            {d.batches.length === 0 ? (
              <p className="muted">{t('hs.noBatches')}</p>
            ) : (
              <table className="table table-dense">
                <thead>
                  <tr>
                    <th>{t('exp.date')}</th><th>{t('hs.how')}</th><th>{t('inv.size')} · {t('inv.color')}</th><th className="num">{t('rcv.qty')}</th>
                    {d.canSeeCost && <th className="num">{t('rcv.unitCost')}</th>}
                    <th>{t('inv.note')}</th><th>{t('inv.by')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.batches.map((b, i) => (
                    <tr key={i}>
                      <td className="nowrap">{when(b.at)}</td>
                      <td>{t(BATCH_LABEL[b.kind])}</td>
                      <td>{b.variantLabel || '—'}</td>
                      <td className="num strong">{num(b.qty)}</td>
                      {d.canSeeCost && <td className="num muted">{b.unitCostFils === null ? '' : money(b.unitCostFils)}</td>}
                      <td className="muted">{b.note}</td>
                      <td className="muted">{b.userName ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
      {history && <HistoryDialog row={history} onClose={() => setHistory(null)} />}
    </Modal>
  );
}

/** A stored time as the shop's calendar day. */
function dayLocal(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
