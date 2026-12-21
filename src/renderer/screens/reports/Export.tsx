import { useCallback, useState } from 'react';
import type { DateRange } from '../../../shared/reports.ts';
import { useApp } from '../../AppContext.tsx';

export function ExportButtons({ onExport, busy }: { onExport(format: 'pdf' | 'xlsx' | 'csv'): void; busy: boolean }) {
  const { t } = useApp();
  return (
    <div className="export-btns" role="group" aria-label={t('rpt.download')}>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onExport('pdf')}>{t('rpt.pdf')}</button>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onExport('xlsx')}>{t('rpt.excel')}</button>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onExport('csv')}>{t('rpt.csv')}</button>
    </div>
  );
}

export function useExport(kind: 'sales' | 'stock' | 'checks' | 'items', range?: DateRange, extra?: { grouped?: boolean; search?: string; categoryId?: number | null }) {
  const { t, run, toast, language } = useApp();
  const [busy, setBusy] = useState(false);
  const go = useCallback(
    async (format: 'pdf' | 'xlsx' | 'csv') => {
      setBusy(true);
      try {
        const r = await run('report.export', { kind, format, range, language, ...extra });
        if (r.path) toast(t('rpt.savedTo', { path: r.path }), 'success');
      } catch {
        /* shown as a toast */
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run, kind, range, language, toast, t, extra?.grouped, extra?.search, extra?.categoryId],
  );
  return { go, busy };
}
