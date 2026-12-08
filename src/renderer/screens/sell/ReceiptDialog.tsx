import type { Receipt } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Modal } from '../../components/Modal.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { localName, variantLabel } from '../inventory/names.ts';

export function ReceiptView({ receipt }: { receipt: Receipt }) {
  const { t, money, num, language } = useApp();
  const locale = language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB';
  return (
    <div className="receipt">
      <div className="receipt-head">
        <span className="strong">{t('rcpt.no', { no: num(receipt.receiptNo) })}</span>
        <span className="muted">{num(new Date(receipt.createdAt).toLocaleString(locale))}</span>
      </div>
      <p className="muted small">{t('pos.soldBy')}: {receipt.repName}{receipt.customerName ? ` · ${t('pos.customer')}: ${receipt.customerName}` : ''}</p>
      <table className="table table-dense">
        <tbody>
          {receipt.lines.map((l) => (
            <tr key={l.id}>
              <td>{localName(l, language)} <span className="muted">{variantLabel(l)}</span></td>
              <td className="num">{num(l.qty)} × {money(l.unitPriceFils)}</td>
              <td className="num strong">{money(l.totalFils)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pos-totals">
        {receipt.discountFils > 0 && <div className="tot-row"><span>{t('pos.discounts')}</span><span className="num">−{money(receipt.discountFils)}</span></div>}
        <div className="tot-total"><span>{t('pos.total')}</span><span className="num">{money(receipt.totalFils)}</span></div>
        {receipt.taxFils > 0 && <div className="tot-row muted small"><span>{t('pos.taxIncluded')}</span><span className="num">{money(receipt.taxFils)}</span></div>}
        {receipt.payments.map((p, i) => (
          <div key={i} className="tot-row muted"><span>{t(`pay.method.${p.method}` as MessageKey)}{p.creditCode ? ` (${p.creditCode})` : ''}</span><span className="num">{money(p.amountFils)}</span></div>
        ))}
      </div>
    </div>
  );
}

/** Print and Save-as-PDF buttons for a receipt. */
export function ReceiptActions({ saleId }: { saleId: number }) {
  const { t, run, toast, status } = useApp();
  const canPrint = status.settings.printer.transport !== 'none';
  return (
    <div className="row-actions">
      {canPrint && (
        <button type="button" className="btn" onClick={async () => {
          try {
            await run('print.sale', { saleId, receipt: true });
            toast(t('rcpt.printed'), 'success');
          } catch {
            /* shown as a toast */
          }
        }}>{t('rcpt.print')}</button>
      )}
      <button type="button" className="btn btn-ghost" onClick={async () => {
        try {
          const { path } = await run('print.salePdf', { saleId });
          if (path) toast(t('rcpt.saved'), 'success');
        } catch {
          /* shown as a toast */
        }
      }}>{t('rcpt.pdf')}</button>
    </div>
  );
}

export function ReceiptDialog({ receipt, onClose }: { receipt: Receipt; onClose(): void }) {
  const { t, money } = useApp();
  return (
    <Modal
      title={t('rcpt.title')}
      size="md"
      onClose={onClose}
      footer={
        <>
          <span className="foot-start"><ReceiptActions saleId={receipt.id} /></span>
          <button type="button" className="btn btn-primary btn-lg" onClick={onClose} autoFocus>{t('rcpt.newSale')}</button>
        </>
      }
    >
      {receipt.changeFils > 0 && (
        <div className="change-banner">
          <span>{t('rcpt.changeDue')}</span>
          <span className="num">{money(receipt.changeFils)}</span>
        </div>
      )}
      <ReceiptView receipt={receipt} />
    </Modal>
  );
}
