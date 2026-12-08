import { useEffect, useRef, useState } from 'react';
import type { Level } from '../../../shared/permissions.ts';
import type { OpenShiftInfo, RecentSale } from '../../../shared/api.ts';
import type { Receipt, ShiftReport } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Field } from '../../components/Field.tsx';
import { MoneyInput } from '../../components/MoneyInput.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { ReceiptActions, ReceiptView } from './ReceiptDialog.tsx';

type CashKind = 'pay_in' | 'pay_out' | 'cash_back' | 'no_sale';
type Open = { kind: 'cash'; cash: CashKind } | { kind: 'x' } | { kind: 'recent' } | { kind: 'close' } | null;

const CASH: { kind: CashKind; label: MessageKey; action: string }[] = [
  { kind: 'pay_in', label: 'sh.payIn', action: 'cash.pay_in' },
  { kind: 'pay_out', label: 'sh.payOut', action: 'cash.pay_out' },
  { kind: 'cash_back', label: 'sh.cashBack', action: 'cash.back' },
  { kind: 'no_sale', label: 'sh.noSale', action: 'cash.open_drawer_no_sale' },
];

export function ShiftMenu({ shift, levels, onClosed }: { shift: OpenShiftInfo; levels: Record<string, Level>; onClosed(): void }) {
  const { t, num, language } = useApp();
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const ref = useRef<HTMLDivElement>(null);
  const can = (a: string) => levels[a] !== undefined && levels[a] !== 'denied';

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  const choose = (o: Open) => { setMenu(false); setOpen(o); };

  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="btn" aria-expanded={menu} onClick={() => setMenu(!menu)}>{t('sh.menu')} ▾</button>
      {menu && (
        <div className="menu" role="menu">
          <p className="menu-note muted small">{t('sh.opened', { time: num(new Date(shift.openedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })), name: shift.openedBy })}</p>
          {CASH.filter((c) => can(c.action)).map((c) => (
            <button key={c.kind} type="button" role="menuitem" className="menu-item" onClick={() => choose({ kind: 'cash', cash: c.kind })}>{t(c.label)}</button>
          ))}
          {(can('sale.void_sale') || can('sale.reprint_receipt')) && <button type="button" role="menuitem" className="menu-item" onClick={() => choose({ kind: 'recent' })}>{t('sh.recent')}</button>}
          {can('shift.x_report') && <button type="button" role="menuitem" className="menu-item" onClick={() => choose({ kind: 'x' })}>{t('sh.x')}</button>}
          {can('shift.close_z') && <button type="button" role="menuitem" className="menu-item strong" onClick={() => choose({ kind: 'close' })}>{t('sh.close')}</button>}
        </div>
      )}
      {open?.kind === 'cash' && <CashDialog kind={open.cash} onClose={() => setOpen(null)} />}
      {open?.kind === 'x' && <XDialog onClose={() => setOpen(null)} />}
      {open?.kind === 'recent' && <RecentDialog canVoid={can('sale.void_sale')} onClose={() => setOpen(null)} />}
      {open?.kind === 'close' && <CloseDialog onClose={() => setOpen(null)} onClosed={() => { setOpen(null); onClosed(); }} />}
    </div>
  );
}

function CashDialog({ kind, onClose }: { kind: CashKind; onClose(): void }) {
  const { t, run, toast } = useApp();
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const label = CASH.find((c) => c.kind === kind)!.label;
  const save = async () => {
    try {
      await run('shift.cash', { kind, amountFils: amount ?? 0, reason });
      toast(t('sh.done'), 'success');
      onClose();
    } catch {
      /* shown as a toast */
    }
  };
  return (
    <Modal title={t(label)} size="sm" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" onClick={() => void save()}>{t(label)}</button></>}>
      {kind !== 'no_sale' && <Field label={t('pay.amount')}><MoneyInput value={amount} onChange={setAmount} /></Field>}
      <Field label={t('sh.reason')}><input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

export function ShiftReportView({ r, title }: { r: ShiftReport; title: string }) {
  const { t, money, num, language } = useApp();
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  const minus = (f: number) => (f ? `−${money(f)}` : money(0));
  const row = (label: MessageKey, value: string, cls = '') => <div className={`tot-row ${cls}`}><span>{t(label)}</span><span className="num">{value}</span></div>;
  return (
    <div className="report">
      <h3 className="sub-heading">{title}</h3>
      <p className="muted small">{num(new Date(r.openedAt).toLocaleString(locale))}{r.closedAt ? ` → ${num(new Date(r.closedAt).toLocaleString(locale))}` : ''} · {r.openedBy}</p>
      <div className="report-cols">
        <div className="pos-totals">
          {row('rep.sales', num(r.salesCount))}
          {row('rep.items', num(r.itemsSold))}
          {row('rep.gross', money(r.grossFils))}
          {row('rep.discounts', minus(r.discountFils))}
          {row('rep.refunds', `${minus(r.refundsTotalFils)} (${num(r.refundsCount)})`)}
          <div className="tot-total"><span>{t('rep.net')}</span><span className="num">{money(r.netFils)}</span></div>
          {r.taxFils > 0 && row('rep.tax', money(r.taxFils), 'muted')}
          {r.voidedCount > 0 && row('rep.voided', num(r.voidedCount), 'muted')}
          <h4 className="field-label">{t('rep.byMethod')}</h4>
          {r.byMethod.map((m) => (
            <div key={m.method} className="tot-row"><span>{t(`pay.method.${m.method}` as MessageKey)}</span><span className="num">{money(m.salesFils - m.refundsFils)}</span></div>
          ))}
        </div>
        <div className="pos-totals">
          <h4 className="field-label">{t('rep.cash')}</h4>
          {row('rep.opening', money(r.openingCashFils))}
          {row('rep.cashSales', money(r.cashSalesFils))}
          {row('rep.cashRefunds', minus(r.cashRefundsFils))}
          {row('rep.payIn', money(r.payInFils))}
          {row('rep.payOut', minus(r.payOutFils))}
          {row('rep.cashBack', minus(r.cashBackFils))}
          {r.noSaleCount > 0 && row('rep.drawerOpens', num(r.noSaleCount), 'muted')}
          <div className="tot-total"><span>{t('rep.expected')}</span><span className="num">{money(r.expectedCashFils)}</span></div>
          {r.countedCashFils !== null && row('rep.counted', money(r.countedCashFils))}
          {r.differenceFils !== null && row('rep.difference', money(r.differenceFils), r.differenceFils === 0 ? 'pos strong' : 'neg strong')}
        </div>
      </div>
    </div>
  );
}

function PrintReport({ shiftId }: { shiftId: number }) {
  const { t, run, toast, status } = useApp();
  if (status.settings.printer.transport === 'none') return null;
  return (
    <button type="button" className="btn foot-start" onClick={async () => {
      try {
        await run('print.shift', { shiftId });
        toast(t('rcpt.printed'), 'success');
      } catch {
        /* shown as a toast */
      }
    }}>{t('rep.print')}</button>
  );
}

function XDialog({ onClose }: { onClose(): void }) {
  const { t, run } = useApp();
  const [r, setR] = useState<ShiftReport | null>(null);
  useEffect(() => {
    run('shift.report', {}).then(setR, onClose);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  return (
    <Modal title={t('sh.x')} size="lg" onClose={onClose} footer={r ? <PrintReport shiftId={r.shiftId} /> : undefined}>
      {r ? <ShiftReportView r={r} title={t('rep.x')} /> : <p className="muted">{t('common.loading')}</p>}
    </Modal>
  );
}

function CloseDialog({ onClose, onClosed }: { onClose(): void; onClosed(): void }) {
  const { t, run, status } = useApp();
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [z, setZ] = useState<ShiftReport | null>(null);
  const close = async () => {
    try {
      const report = await run('shift.close', { countedCashFils: counted ?? 0, note });
      setZ(report);
      if (status.settings.printer.transport !== 'none' && status.settings.printer.autoPrint) {
        run('print.shift', { shiftId: report.shiftId }, { quiet: true }).catch(() => undefined);
      }
    } catch {
      /* shown as a toast */
    }
  };
  if (z) {
    return (
      <Modal title={t('sh.closed')} size="lg" onClose={onClosed} footer={<><PrintReport shiftId={z.shiftId} /><button type="button" className="btn btn-primary" onClick={onClosed}>{t('common.close')}</button></>}>
        <ShiftReportView r={z} title={t('rep.z')} />
      </Modal>
    );
  }
  return (
    <Modal title={t('sh.close')} size="sm" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><button type="button" className="btn btn-primary" disabled={counted === null} onClick={() => void close()}>{t('sh.closeNow')}</button></>}>
      <p className="muted">{t('sh.closeHelp')}</p>
      <Field label={t('sh.counted')}><MoneyInput value={counted} onChange={setCounted} /></Field>
      <Field label={`${t('inv.note')} (${t('common.optional')})`}><input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

function RecentDialog({ canVoid, onClose }: { canVoid: boolean; onClose(): void }) {
  const { t, run, money, num, language, toast } = useApp();
  const [list, setList] = useState<RecentSale[] | null>(null);
  const [viewing, setViewing] = useState<Receipt | null>(null);
  const load = () => run('sale.recent', undefined).then(setList, () => setList([]));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';

  const view = async (no: number) => {
    try {
      setViewing(await run('sale.find', { receiptNo: no }));
    } catch {
      /* shown as a toast */
    }
  };
  const voidSale = async (s: RecentSale) => {
    if (!window.confirm(t('recent.voidConfirm', { no: num(s.receiptNo) }))) return;
    try {
      setViewing(await run('sale.void', { saleId: s.id }));
      toast(t('recent.voided'), 'success');
      void load();
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <Modal title={t('recent.title')} size="lg" onClose={onClose}>
      {viewing ? (
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setViewing(null)}>{t('common.back')}</button>
          {viewing.status === 'voided' && <p className="form-error">{t('ret.voided')}</p>}
          <ReceiptView receipt={viewing} />
          <ReceiptActions saleId={viewing.id} />
        </>
      ) : !list ? (
        <p className="muted">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <p className="muted">{t('recent.none')}</p>
      ) : (
        <table className="table table-dense">
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className={s.status === 'voided' ? 'row-dim' : ''}>
                <td className="strong">#{num(s.receiptNo)}</td>
                <td className="muted">{num(new Date(s.createdAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }))}</td>
                <td>{s.cashierName}</td>
                <td className="num">{num(s.itemsCount)}</td>
                <td className="num strong">{money(s.totalFils)}</td>
                <td>{s.status === 'voided' && <span className="pill">{t('recent.voided')}</span>}</td>
                <td className="row-actions-cell">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void view(s.receiptNo)}>{t('recent.view')}</button>
                  {canVoid && s.status === 'completed' && <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => void voidSale(s)}>{t('recent.void')}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
