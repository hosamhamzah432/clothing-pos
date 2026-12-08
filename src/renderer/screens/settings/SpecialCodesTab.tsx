import { useEffect, useState } from 'react';
import type { SpecialCodeStatus } from '../../../shared/types.ts';
import { useApp } from '../../AppContext.tsx';
import { CodeInput, Field } from '../../components/Field.tsx';

function SpecialCard({ s, onChange }: { s: SpecialCodeStatus; onChange(list: SpecialCodeStatus[]): void }) {
  const { t, run, toast } = useApp();
  const [code, setCode] = useState('');
  const [enabled, setEnabled] = useState(s.isSet ? s.isEnabled : true);
  const [pct, setPct] = useState(String('displayPct' in s.config ? s.config.displayPct : 30));
  const isPrivacy = s.kind === 'privacy';

  const save = async () => {
    try {
      onChange(await run('special.save', { kind: s.kind, code: code || null, enabled, config: isPrivacy ? { displayPct: Number(pct) } : undefined }));
      setCode('');
      toast(t('common.saved'), 'success');
    } catch {
      /* shown as a toast */
    }
  };

  const remove = async () => {
    if (!window.confirm(t('special.removeConfirm'))) return;
    try {
      onChange(await run('special.remove', { kind: s.kind }));
    } catch {
      /* shown as a toast */
    }
  };

  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <header className="panel-head panel-head-row">
        <div>
          <h2>{isPrivacy ? t('special.privacy') : t('special.duress')}</h2>
          <p className="muted measure">{isPrivacy ? t('special.privacyHelp') : t('special.duressHelp')}</p>
        </div>
        <span className={s.isSet && s.isEnabled ? 'pill pill-ok' : 'pill'}>
          {!s.isSet ? t('special.notSet') : s.isEnabled ? t('common.on') : t('common.off')}
        </span>
      </header>
      <div className="grid-2">
        <Field label={t('special.code')} hint={s.isSet ? t('special.codeSetHint') : t('setup.adminCodeHint')}>
          <CodeInput value={code} onChange={setCode} />
        </Field>
        {isPrivacy && (
          <Field label={t('special.percent')}>
            <span className="inline-field">
              <input className="input input-num" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value.replace(/\D/g, '').slice(0, 3))} />
              <span>{t('special.percentSuffix')}</span>
            </span>
          </Field>
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>{t('special.enabled')}</span>
      </label>
      <div className="form-actions">
        {s.isSet && <button type="button" className="btn btn-ghost" onClick={() => void remove()}>{t('common.remove')}</button>}
        <button type="submit" className="btn btn-primary" disabled={!s.isSet && !code}>{t('common.save')}</button>
      </div>
    </form>
  );
}

export function SpecialCodesTab() {
  const { t, run } = useApp();
  const [list, setList] = useState<SpecialCodeStatus[] | null>(null);
  useEffect(() => {
    run('special.list', {}).then(setList, () => setList([]));
  }, [run]);
  if (!list) return <div className="panel"><p className="muted">{t('common.loading')}</p></div>;
  return (
    <div className="stack">
      <p className="muted">{t('special.help')}</p>
      {list.map((s) => <SpecialCard key={`${s.kind}-${s.isSet}`} s={s} onChange={setList} />)}
    </div>
  );
}
