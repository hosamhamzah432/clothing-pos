import type { ChangeEvent } from 'react';
import { useState } from 'react';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';
import { Icon } from '../../components/Icon.tsx';

export function StoreTab() {
  const { t, status, setStatus, run, toast } = useApp();
  const [store, setStore] = useState(status.settings.store);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof store) => (e: ChangeEvent<HTMLInputElement>) => setStore({ ...store, [k]: e.target.value });

  const save = async () => {
    setBusy(true);
    try {
      const settings = await run('settings.update', { key: 'store', value: store });
      setStatus({ ...status, settings });
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  const chooseLogo = async () => {
    try {
      const { logoDataUrl } = await run('settings.chooseLogo', {});
      setStatus({ ...status, logoDataUrl });
    } catch {
      /* shown as a toast */
    }
  };

  const removeLogo = async () => {
    try {
      await run('settings.removeLogo', {});
      setStatus({ ...status, logoDataUrl: null });
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <div className="panel">
      <header className="panel-head">
        <h2>{t('store.heading')}</h2>
        <p className="muted">{t('store.help')}</p>
      </header>

      <div className="logo-row">
        <div className="logo-preview">
          {status.logoDataUrl ? <img src={status.logoDataUrl} alt="" /> : <span className="muted"><Icon name="image" size={28} /></span>}
        </div>
        <div>
          <p className="field-label">{t('store.logo')}</p>
          <p className="field-hint">{status.logoDataUrl ? '' : t('store.noLogo')} {t('store.logoHelp')}</p>
          <div className="row-actions">
            <button type="button" className="btn" onClick={chooseLogo}>{status.logoDataUrl ? t('store.changeLogo') : t('store.chooseLogo')}</button>
            {status.logoDataUrl && <button type="button" className="btn btn-ghost" onClick={removeLogo}>{t('store.removeLogo')}</button>}
          </div>
        </div>
      </div>

      <form className="grid-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label={t('store.name')}><input className="input" dir="ltr" value={store.name} onChange={set('name')} /></Field>
        <Field label={t('store.nameAr')}><input className="input" dir="rtl" value={store.nameAr} onChange={set('nameAr')} /></Field>
        <Field label={t('store.address')}><input className="input" dir="ltr" value={store.address} onChange={set('address')} /></Field>
        <Field label={t('store.addressAr')}><input className="input" dir="rtl" value={store.addressAr} onChange={set('addressAr')} /></Field>
        <Field label={t('store.phone')}><input className="input" dir="ltr" inputMode="tel" value={store.phone} onChange={set('phone')} /></Field>
        <Field label={`${t('store.taxNumber')} (${t('common.optional')})`}><input className="input" dir="ltr" value={store.taxNumber} onChange={set('taxNumber')} /></Field>
        <div className="form-actions span-2">
          <button type="submit" className="btn btn-primary" disabled={busy}>{t('common.save')}</button>
        </div>
      </form>
    </div>
  );
}
