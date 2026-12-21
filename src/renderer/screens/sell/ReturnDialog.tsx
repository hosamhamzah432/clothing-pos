import { useEffect, useState } from 'react';
import type { PaymentMethod, Receipt, RefundMethod, RefundResult } from '../../../shared/sales.ts';
import { refundShare } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { localName, variantLabel } from '../inventory/names.ts';

export function ReturnDialog({ initialReceiptNo, canRefund, canExchange, methods, onClose, onExchangeCredit }: {
  /** Opened from a receipt in Reports: look it up straight away. */
  initialReceiptNo?: number;
  canRefund: boolean;
  canExchange: boolean;
  methods: PaymentMethod[];
  onClose(): void;
  onExchangeCredit(credit: { code: string; balanceFils: number }): void;
}) {
  const { t, run, money, num, language, status, toast } = useApp();

  const printSlip = async (refundNo: number) => {
    try {
      await run('print.refund', { refundNo });
      toast(t('rcpt.printed'), 'success');
    } catch {
      /* shown as a toast */
    }
  };
  const [no, setNo] = useState(initialReceiptNo ? String(initialReceiptNo) : '');
  const [sale, setSale] = useState<Receipt | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [mode, setMode] = useState<'refund' | 'exchange'>(canRefund ? 'refund' : 'exchange');
  const [method, setMethod] = useState<RefundMethod>('cash');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<RefundResult | null>(null);
  const [busy, setBusy] = useState(false);

  const find = async (typed?: string) => {
    const n = Number((typed ?? no).replace(/\D/g, ''));
    if (!n) return;
    try {
      const r = await run('sale.find', { receiptNo: n });
      setSale(r);
      setQty({});
      setRestock(Object.fromEntries(r.lines.map((l) => [l.id, true])));
      setResult(null);
    } catch {
      setSale(null);
    }
  };

  useEffect(() => {
    if (initialReceiptNo) void find(String(initialReceiptNo));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const total = sale ? sale.lines.reduce((s, l) => s + (qty[l.id] ? refundShare(l.totalFils, l.qty, l.returnedQty, qty[l.id]) : 0), 0) : 0;
  const pieces = Object.values(qty).reduce((s, n) => s + n, 0);

  const submit = async () => {
    if (!sale || pieces === 0) return;
    setBusy(true);
    try {
      const r = await run('refund.create', {
        saleId: sale.id,
        items: sale.lines.filter((l) => qty[l.id]).map((l) => ({ saleItemId: l.id, qty: qty[l.id], restock: restock[l.id] !== false })),
        method: mode === 'exchange' ? 'credit' : method,
        reason,
        exchange: mode === 'exchange',
      });
      setResult(r);
      if (mode === 'exchange' && r.creditCode) onExchangeCredit({ code: r.creditCode, balanceFils: r.totalFils });
      if (status.settings.printer.transport !== 'none' && status.settings.printer.autoPrint) void printSlip(r.refundNo);
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  const expired = sale && sale.returnDaysLeft === 0;

  return (
    <Modal title={t('ret.title')} size="xl" onClose={onClose}>
      <form className="inline-field" onSubmit={(e) => { e.preventDefault(); void find(); }}>
        <Field label={t('ret.receiptNo')}>
          <input className="input input-lg" dir="ltr" inputMode="numeric" value={no} onChange={(e) => setNo(e.target.value)} autoFocus />
        </Field>
        <button type="submit" className="btn btn-primary">{t('ret.find')}</button>
      </form>

      {result && (
        <div className="change-banner">
          <span>{t('ret.done', { amount: money(result.totalFils) })} · {t(`pay.method.${result.method}` as MessageKey)}</span>
          {result.creditCode && <span className="mono">{t('rcpt.creditCode', { code: result.creditCode })}</span>}
          {status.settings.printer.transport !== 'none' && <button type="button" className="btn btn-sm" onClick={() => void printSlip(result.refundNo)}>{t('ret.print')}</button>}
        </div>
      )}

      {sale && !result && (
        sale.status === 'voided' ? (
          <p className="form-error">{t('ret.voided')}</p>
        ) : (
          <>
            <p className={expired ? 'form-error' : 'muted'}>
              {t('rcpt.no', { no: num(sale.receiptNo) })} · {num(new Date(sale.createdAt).toLocaleDateString(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB'))} ·{' '}
              {expired ? t('ret.expired') : t('ret.daysLeft', { days: sale.returnDaysLeft })}
            </p>
            <table className="table table-edit">
              <thead>
                <tr>
                  <th>{t('inv.item')}</th>
                  <th className="num">{t('ret.bought')}</th>
                  <th className="num">{t('ret.returned')}</th>
                  <th>{t('ret.returning')}</th>
                  <th>{t('ret.restock')}</th>
                  <th className="num">{t('pos.total')}</th>
                </tr>
              </thead>
              <tbody>
                {sale.lines.map((l) => {
                  const left = l.qty - l.returnedQty;
                  const q = qty[l.id] ?? 0;
                  return (
                    <tr key={l.id} className={left === 0 ? 'row-dim' : ''}>
                      <td><span className="strong">{localName(l, language)}</span> <span className="muted">{variantLabel(l)}</span></td>
                      <td className="num">{num(l.qty)} × {money(l.unitPriceFils)}</td>
                      <td className="num">{num(l.returnedQty)}</td>
                      <td>
                        <div className="stepper">
                          <button type="button" disabled={q === 0} onClick={() => setQty({ ...qty, [l.id]: q - 1 })}>−</button>
                          <span>{num(q)}</span>
                          <button type="button" disabled={q >= left} onClick={() => setQty({ ...qty, [l.id]: q + 1 })}>+</button>
                        </div>
                      </td>
                      <td><input type="checkbox" checked={restock[l.id] !== false} onChange={(e) => setRestock({ ...restock, [l.id]: e.target.checked })} aria-label={t('ret.restock')} /></td>
                      <td className="num">{q ? money(refundShare(l.totalFils, l.qty, l.returnedQty, q)) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="grid-2">
              <Field label={t('ret.method')}>
                <div className="segmented">
                  {canRefund && methods.filter((m) => m !== 'credit').map((m) => (
                    <button key={m} type="button" className={mode === 'refund' && method === m ? 'on' : ''} onClick={() => { setMode('refund'); setMethod(m); }}>{t(`pay.method.${m}` as MessageKey)}</button>
                  ))}
                  {canRefund && (
                    <button type="button" className={mode === 'refund' && method === 'credit' ? 'on' : ''} onClick={() => { setMode('refund'); setMethod('credit'); }}>{t('pay.method.credit')}</button>
                  )}
                  {canExchange && (
                    <button type="button" className={mode === 'exchange' ? 'on' : ''} onClick={() => setMode('exchange')}>{t('ret.exchange')}</button>
                  )}
                </div>
                {mode === 'exchange' && <span className="field-hint">{t('ret.exchangeHelp')}</span>}
              </Field>
              <Field label={`${t('ret.reason')} (${t('common.optional')})`}>
                <input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
              </Field>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-primary btn-lg" disabled={pieces === 0 || busy} onClick={() => void submit()}>
                <Icon name="check" size={18} />
                {mode === 'exchange' ? t('ret.exchange') : t('ret.refund', { amount: money(total) })}
              </button>
            </div>
          </>
        )
      )}
    </Modal>
  );
}
