import { useMemo, useState } from 'react';
import type { ReceiptBlock, ReceiptLanguage } from '../../../shared/receipt.ts';
import { buildReceiptHtml, DEFAULT_BLOCKS } from '../../../shared/receipt.ts';
import type { Receipt } from '../../../shared/sales.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';

const TEXT_TYPES = new Set(['returnPolicy', 'text', 'thankYou']);

function sampleReceipt(cashier: string): Receipt {
  return {
    id: 0, receiptNo: 1024, createdAt: new Date().toISOString(), status: 'completed', cashierName: cashier, repName: 'Omar',
    customerName: 'Lina', customerPhone: '0790000000',
    lines: [
      { id: 1, nameEn: 'Oxford shirt', nameAr: 'قميص أكسفورد', size: 'L', color: 'Blue', barcode: '', qty: 1, listPriceFils: 16000, unitPriceFils: 16000, lineDiscountFils: 0, cartDiscountFils: 0, totalFils: 16000, returnedQty: 0 },
      { id: 2, nameEn: 'Slim jeans', nameAr: 'جينز سليم', size: '32', color: 'Blue', barcode: '', qty: 2, listPriceFils: 22000, unitPriceFils: 22000, lineDiscountFils: 4400, cartDiscountFils: 0, totalFils: 39600, returnedQty: 0 },
    ],
    subtotalFils: 60000, discountFils: 4400, totalFils: 55600, taxFils: 0,
    payments: [{ method: 'cash', amountFils: 55600, tenderedFils: 60000, changeFils: 4400, creditCode: null }],
    changeFils: 4400, returnDaysLeft: 3,
  };
}

export function ReceiptDesignTab() {
  const { t, status, setStatus, run, toast } = useApp();
  const [blocks, setBlocks] = useState<ReceiptBlock[]>(status.settings.receipt.blocks);
  const [language, setLanguage] = useState<ReceiptLanguage>(status.settings.receipt.language);
  const paper = status.settings.printer.paperWidthMm;

  const html = useMemo(
    () => buildReceiptHtml({ kind: 'sale', receipt: sampleReceipt(status.session?.userName ?? '') }, { paperWidthMm: paper, language, blocks }, {
      store: status.settings.store, logoDataUrl: status.logoDataUrl, currency: status.settings.region.currency,
      digits: status.settings.region.digits, now: new Date().toISOString(),
    }),
    [blocks, language, paper, status],
  );

  const update = (i: number, patch: Partial<ReceiptBlock>) => setBlocks(blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j], next[i]];
    setBlocks(next);
  };

  const save = async () => {
    try {
      const settings = await run('settings.update', { key: 'receipt', value: { language, blocks } });
      setStatus({ ...status, settings });
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <div className="designer">
      <div className="panel">
        <header className="panel-head"><h2>{t('rd.title')}</h2><p className="muted">{t('rd.help')}</p></header>
        <Field label={t('rd.language')}>
          <div className="segmented">
            {(['ar', 'en', 'both'] as const).map((l) => (
              <button key={l} type="button" className={language === l ? 'on' : ''} onClick={() => setLanguage(l)}>
                {l === 'en' ? t('common.english') : l === 'ar' ? t('common.arabic') : t('rd.both')}
              </button>
            ))}
          </div>
        </Field>
        <ol className="block-list">
          {blocks.map((b, i) => (
            <li key={b.id} className={b.show ? 'block-item' : 'block-item off'}>
              <div className="block-row">
                <input type="checkbox" checked={b.show} onChange={(e) => update(i, { show: e.target.checked })} aria-label={t(`blk.${b.type}` as MessageKey)} />
                <span className="block-name">{t(`blk.${b.type}` as MessageKey)}</span>
                {b.type !== 'divider' && b.show && (
                  <>
                    <div className="segmented seg-sm">
                      {(['start', 'center', 'end'] as const).map((a) => (
                        <button key={a} type="button" className={b.align === a ? 'on' : ''} onClick={() => update(i, { align: a })}>{t(a === 'start' ? 'rd.left' : a === 'center' ? 'rd.center' : 'rd.right')}</button>
                      ))}
                    </div>
                    <div className="segmented seg-sm">
                      {(['s', 'm', 'l'] as const).map((sz) => (
                        <button key={sz} type="button" className={b.size === sz ? 'on' : ''} onClick={() => update(i, { size: sz })}>{t(sz === 's' ? 'rd.small' : sz === 'm' ? 'rd.medium' : 'rd.large')}</button>
                      ))}
                    </div>
                    <button type="button" className={b.bold ? 'btn btn-sm on-bold' : 'btn btn-sm'} aria-pressed={b.bold} onClick={() => update(i, { bold: !b.bold })}><strong>{t('rd.bold')}</strong></button>
                  </>
                )}
                <span className="toolbar-spacer" />
                <button type="button" className="icon-btn" aria-label={t('rd.up')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="icon-btn" aria-label={t('rd.down')} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}>↓</button>
                {b.type === 'text' && <button type="button" className="icon-btn" aria-label={t('rd.remove')} onClick={() => setBlocks(blocks.filter((_, j) => j !== i))}><Icon name="close" size={16} /></button>}
              </div>
              {b.show && TEXT_TYPES.has(b.type) && (
                <div className="grid-2 block-text">
                  <input className="input input-sm" dir="ltr" placeholder={t('rd.textEn')} value={b.textEn ?? ''} maxLength={300} onChange={(e) => update(i, { textEn: e.target.value })} />
                  <input className="input input-sm" dir="rtl" placeholder={t('rd.textAr')} value={b.textAr ?? ''} maxLength={300} onChange={(e) => update(i, { textAr: e.target.value })} />
                </div>
              )}
              {b.show && b.type === 'items' && (
                <label className="check small block-text"><input type="checkbox" checked={b.detail !== false} onChange={(e) => update(i, { detail: e.target.checked })} />{t('rd.details')}</label>
              )}
            </li>
          ))}
        </ol>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost foot-start" onClick={() => window.confirm(t('rd.resetConfirm')) && setBlocks(DEFAULT_BLOCKS)}>{t('rd.reset')}</button>
          <button type="button" className="btn" onClick={() => setBlocks([...blocks, { id: `t${Date.now()}`, type: 'text', show: true, align: 'center', size: 'm', bold: false, textEn: '', textAr: '' }])}>
            <Icon name="plus" size={16} />{t('rd.addText')}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button>
        </div>
      </div>
      <aside className="receipt-preview-wrap">
        <span className="field-label">{t('rd.preview')} · {paper} mm</span>
        <iframe className="receipt-preview" title={t('rd.preview')} sandbox="" srcDoc={html} style={{ width: `${paper}mm` }} />
      </aside>
    </div>
  );
}
