import { useEffect, useState } from 'react';
import type { AppSettings } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { DRAWER_MODES, MAX_PAPER_MM, MIN_PAPER_MM, type DrawerMode } from '../../../shared/receipt.ts';

const DRAWER_LABEL: Record<DrawerMode, MessageKey> = { every: 'prn.drawerEvery', cash: 'prn.drawerCash', never: 'prn.drawerNever' };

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
  // The paper width is typed; kept as text while typing so it can be cleared and retyped.
  const [paper, setPaper] = useState(String(status.settings.printer.paperWidthMm));
  const paperNum = Number(paper);
  const paperOk = Number.isInteger(paperNum) && paperNum >= MIN_PAPER_MM && paperNum <= MAX_PAPER_MM;
  const setPaperMm = (v: string) => {
    const clean = v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '').slice(0, 3);
    setPaper(clean);
    setP((cur) => ({ ...cur, paperWidthMm: Number(clean) || cur.paperWidthMm }));
  };
  const [printers, setPrinters] = useState<{ name: string; isDefault: boolean }[] | null>(null);

  useEffect(() => {
    run('print.printers', undefined).then((list) => {
      setPrinters(list);
      setP((cur) => (cur.printerName ? cur : { ...cur, printerName: list.find((x) => x.isDefault)?.name ?? list[0]?.name ?? '' }));
    }, () => setPrinters([]));
  }, [run]);

  const save = async () => {
    if (!paperOk) {
      toast(t('prn.paperRange', { min: String(MIN_PAPER_MM), max: String(MAX_PAPER_MM) }), 'error');
      return false;
    }
    try {
      const settings = await run('settings.update', { key: 'printer', value: { ...p, paperWidthMm: paperNum } });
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

  const testDrawer = async () => {
    if (canConfigure && JSON.stringify(p) !== JSON.stringify(status.settings.printer) && !(await save())) return;
    try {
      await run('print.testDrawer', {});
      toast(t('prn.drawerTested'), 'success');
    } catch {
      /* shown as a toast */
    }
  };
  const hasDrawer = p.transport !== 'none' || p.drawerPort !== '';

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
            <Field label={t('prn.paper')} hint={t('prn.paperHint', { min: String(MIN_PAPER_MM), max: String(MAX_PAPER_MM) })} error={paperOk ? null : t('prn.paperRange', { min: String(MIN_PAPER_MM), max: String(MAX_PAPER_MM) })}>
              <span className="inline-field">
                <input className="input input-num" inputMode="numeric" dir="ltr" value={paper} disabled={!canConfigure} onChange={(e) => setPaperMm(e.target.value)} aria-label={t('prn.paper')} />
                <span>mm</span>
                <span className="segmented segmented-sm">
                  {[80, 58].map((w) => (
                    <button key={w} type="button" className={paperNum === w ? 'on' : ''} disabled={!canConfigure} onClick={() => setPaperMm(String(w))}>{w}</button>
                  ))}
                </span>
              </span>
            </Field>
            <Field label={t('prn.copies')}>
              <input className="input input-num" inputMode="numeric" value={p.copies} disabled={!canConfigure} onChange={(e) => setP({ ...p, copies: Math.min(5, Number(e.target.value.replace(/\D/g, '')) || 1) })} />
            </Field>
          </div>
          <div className="check-stack">
            <label className="check"><input type="checkbox" checked={p.autoPrint} disabled={!canConfigure} onChange={(e) => setP({ ...p, autoPrint: e.target.checked })} /><span>{t('prn.auto')}</span></label>
            {p.transport !== 'driver' && <label className="check"><input type="checkbox" checked={p.cut} disabled={!canConfigure} onChange={(e) => setP({ ...p, cut: e.target.checked })} /><span>{t('prn.cut')}</span></label>}
          </div>
        </>
      )}

      <fieldset className="fieldset">
        <legend>{t('prn.drawerTitle')}</legend>
        <p className="field-hint">{t('prn.drawerHelp')}</p>
        <div className="grid-3">
          <Field label={t('prn.drawerWhen')}>
            <select className="input" value={p.drawerMode} disabled={!canConfigure} onChange={(e) => setP({ ...p, drawerMode: e.target.value as DrawerMode })}>
              {DRAWER_MODES.map((m) => <option key={m} value={m}>{t(DRAWER_LABEL[m])}</option>)}
            </select>
          </Field>
          <Field label={t('prn.drawerPlug')}>
            <select className="input" value={p.drawerPort ? 'com' : 'printer'} disabled={!canConfigure} onChange={(e) => setP({ ...p, drawerPort: e.target.value === 'com' ? (p.drawerPort || 'COM3') : '' })}>
              <option value="printer">{t('prn.drawerViaPrinter')}</option>
              <option value="com">{t('prn.drawerViaCom')}</option>
            </select>
          </Field>
          {p.drawerPort !== '' && (
            <Field label={t('prn.drawerPort')} hint={t('prn.drawerPortHint')}>
              <input className="input mono" dir="ltr" value={p.drawerPort} disabled={!canConfigure} placeholder="COM3" onChange={(e) => setP({ ...p, drawerPort: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'COM' })} />
            </Field>
          )}
        </div>
        {p.drawerPort === '' && p.transport === 'none' && <p className="form-error">{t('prn.drawerNeedsPrinter')}</p>}
        {status.store === 'assaf' && p.drawerMode !== 'never' && <p className="callout callout-warn">{t('st2.sharedDrawer')}</p>}
      </fieldset>

      <div className="form-actions">
        {canTest && hasDrawer && <button type="button" className="btn" onClick={() => void testDrawer()}>{t('prn.testDrawer')}</button>}
        {canTest && p.transport !== 'none' && <button type="button" className="btn" onClick={() => void test()}>{t('prn.test')}</button>}
        {canConfigure && <button type="submit" className="btn btn-primary">{t('common.save')}</button>}
      </div>
    </form>
  );
}
