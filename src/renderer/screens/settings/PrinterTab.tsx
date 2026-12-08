import { useEffect, useState } from 'react';
import type { AppSettings } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';

type Transport = AppSettings['printer']['transport'];
const OPTIONS: { id: Transport; label: MessageKey; help?: MessageKey }[] = [
  { id: 'driver', label: 'prn.driver', help: 'prn.driverHelp' },
  { id: 'network', label: 'prn.network', help: 'prn.networkHelp' },
  { id: 'raw', label: 'prn.raw', help: 'prn.rawHelp' },
  { id: 'none', label: 'prn.none' },
];

export function PrinterTab({ canConfigure, canTest }: { canConfigure: boolean; canTest: boolean }) {
  const { t, status, setStatus, run, toast } = useApp();
  const [p, setP] = useState(status.settings.printer);
  const [printers, setPrinters] = useState<{ name: string; isDefault: boolean }[] | null>(null);

  useEffect(() => {
    run('print.printers', undefined).then((list) => {
      setPrinters(list);
      setP((cur) => (cur.printerName ? cur : { ...cur, printerName: list.find((x) => x.isDefault)?.name ?? list[0]?.name ?? '' }));
    }, () => setPrinters([]));
  }, [run]);

  const save = async () => {
    try {
      const settings = await run('settings.update', { key: 'printer', value: p });
      setStatus({ ...status, settings });
      toast(t('common.saved'), 'success');
      return true;
    } catch {
      return false;
    }
  };

  const test = async () => {
    if (canConfigure && JSON.stringify(p) !== JSON.stringify(status.settings.printer) && !(await save())) return;
    try {
      await run('print.test', {});
      toast(t('prn.testSent'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <header className="panel-head"><h2>{t('set.printer')}</h2><p className="muted">{t('set.printerHelp')}</p></header>
      <Field label={t('prn.connection')}>
        <div className="choice-list">
          {OPTIONS.map((o) => (
            <label key={o.id} className={p.transport === o.id ? 'choice on' : 'choice'}>
              <input type="radio" name="transport" checked={p.transport === o.id} disabled={!canConfigure} onChange={() => setP({ ...p, transport: o.id })} />
              <span>
                <span className="strong">{t(o.label)}</span>
                {o.help && <span className="field-hint block">{t(o.help)}</span>}
              </span>
            </label>
          ))}
        </div>
      </Field>

      {(p.transport === 'driver' || p.transport === 'raw') && (
        <Field label={t('prn.choose')}>
          {printers && printers.length === 0 ? (
            <p className="form-error">{t('prn.noneFound')}</p>
          ) : (
            <select className="input" value={p.printerName} disabled={!canConfigure} onChange={(e) => setP({ ...p, printerName: e.target.value })}>
              {(printers ?? []).map((x) => <option key={x.name} value={x.name}>{x.name}{x.isDefault ? ` ${t('prn.default')}` : ''}</option>)}
            </select>
          )}
        </Field>
      )}
      {p.transport === 'network' && (
        <div className="grid-3">
          <Field label={t('prn.ip')}><input className="input mono" dir="ltr" value={p.host} placeholder="192.168.1.50" disabled={!canConfigure} onChange={(e) => setP({ ...p, host: e.target.value.trim() })} /></Field>
          <Field label={t('prn.port')}><input className="input input-num" inputMode="numeric" value={p.port} disabled={!canConfigure} onChange={(e) => setP({ ...p, port: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></Field>
        </div>
      )}

      {p.transport !== 'none' && (
        <>
          <div className="grid-3">
            <Field label={t('prn.paper')}>
              <div className="segmented">
                {([80, 58] as const).map((w) => (
                  <button key={w} type="button" className={p.paperWidthMm === w ? 'on' : ''} disabled={!canConfigure} onClick={() => setP({ ...p, paperWidthMm: w })}>{w} mm</button>
                ))}
              </div>
            </Field>
            <Field label={t('prn.copies')}>
              <input className="input input-num" inputMode="numeric" value={p.copies} disabled={!canConfigure} onChange={(e) => setP({ ...p, copies: Math.min(5, Number(e.target.value.replace(/\D/g, '')) || 1) })} />
            </Field>
          </div>
          <div className="check-stack">
            <label className="check"><input type="checkbox" checked={p.autoPrint} disabled={!canConfigure} onChange={(e) => setP({ ...p, autoPrint: e.target.checked })} /><span>{t('prn.auto')}</span></label>
            <label className="check"><input type="checkbox" checked={p.openDrawerOnCash} disabled={!canConfigure} onChange={(e) => setP({ ...p, openDrawerOnCash: e.target.checked })} /><span>{t('prn.drawer')}</span></label>
            {p.transport !== 'driver' && <label className="check"><input type="checkbox" checked={p.cut} disabled={!canConfigure} onChange={(e) => setP({ ...p, cut: e.target.checked })} /><span>{t('prn.cut')}</span></label>}
          </div>
        </>
      )}

      <div className="form-actions">
        {canTest && p.transport !== 'none' && <button type="button" className="btn" onClick={() => void test()}>{t('prn.test')}</button>}
        {canConfigure && <button type="submit" className="btn btn-primary">{t('common.save')}</button>}
      </div>
    </form>
  );
}
