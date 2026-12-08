import { useState } from 'react';
import { useApp } from '../../AppContext.tsx';

export function SecurityTab() {
  const { t, status, setStatus, run, toast } = useApp();
  const [minutes, setMinutes] = useState(String(status.settings.security.idleLockMinutes));

  const save = async () => {
    try {
      const settings = await run('settings.update', { key: 'security', value: { idleLockMinutes: Number(minutes) } });
      setStatus({ ...status, settings });
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <header className="panel-head"><h2>{t('security.heading')}</h2></header>
      <label className="inline-field">
        <span>{t('security.idle')}</span>
        <input className="input input-num" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        <span>{t('security.idleSuffix')}</span>
      </label>
      <p className="field-hint">{t('security.idleHelp')}</p>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">{t('common.save')}</button>
      </div>
    </form>
  );
}
