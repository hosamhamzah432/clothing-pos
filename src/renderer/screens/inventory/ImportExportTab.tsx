import { useState } from 'react';
import type { ImportPreview } from '../../../shared/inventory.ts';
import { CSV_COLUMNS } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { downloadText } from './download.ts';

export function ImportExportTab({ canImport, canExport }: { canImport: boolean; canExport: boolean }) {
  const { t, run, toast, num } = useApp();
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);

  const exportCsv = async () => {
    try {
      const { csv: text } = await run('inv.exportCsv', {});
      downloadText(`items-${new Date().toISOString().slice(0, 10)}.csv`, text);
    } catch {
      /* shown as a toast */
    }
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setFileName(file.name);
    setCsv(text);
    setPreview(null);
    try {
      setPreview(await run('inv.importPreview', { csv: text }));
    } catch {
      setCsv(null);
    }
  };

  const apply = async () => {
    if (!csv) return;
    setBusy(true);
    try {
      await run('inv.importApply', { csv });
      toast(t('io.done'), 'success');
      setCsv(null);
      setPreview(null);
      setFileName('');
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {canExport && (
        <div className="panel">
          <header className="panel-head">
            <h2>{t('io.export')}</h2>
            <p className="muted measure">{t('io.exportHelp')}</p>
          </header>
          <div className="row-actions">
            <button type="button" className="btn btn-primary" onClick={() => void exportCsv()}>{t('io.download')}</button>
          </div>
        </div>
      )}
      {canImport && (
        <div className="panel">
          <header className="panel-head">
            <h2>{t('io.import')}</h2>
            <p className="muted measure">{t('io.importHelp', { columns: CSV_COLUMNS.join(', ') })}</p>
          </header>
          <div className="row-actions">
            <label className="btn">
              {t('io.chooseFile')}
              <input type="file" accept=".csv,text/csv" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            <button type="button" className="btn btn-ghost" onClick={() => downloadText('items-template.csv', '﻿' + CSV_COLUMNS.join(',') + '\r\n')}>{t('io.template')}</button>
            {fileName && <span className="muted">{fileName}</span>}
          </div>
          {preview && (
            <>
              <p className="strong">{t('io.preview', { creates: preview.creates, updates: preview.updates, errors: preview.errors })}</p>
              {preview.newCategories.length > 0 && <p className="muted">{t('io.newCategories', { names: preview.newCategories.join(', ') })}</p>}
              {preview.errors > 0 && (
                <table className="table table-dense">
                  <thead><tr><th>{t('io.line')}</th><th>{t('io.problem')}</th></tr></thead>
                  <tbody>
                    {preview.rows.filter((r) => !r.ok).slice(0, 200).map((r) => (
                      <tr key={r.line}><td className="num">{num(r.line)}</td><td dir="ltr" className="align-start">{r.message}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className="form-actions">
                <button type="button" className="btn btn-primary" disabled={busy || preview.creates + preview.updates === 0} onClick={() => void apply()}>
                  {t('io.apply', { count: preview.creates + preview.updates })}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
