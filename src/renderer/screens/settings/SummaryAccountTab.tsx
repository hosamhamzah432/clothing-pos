import { useEffect, useState } from 'react';
import { useApp } from '../../AppContext.tsx';
import { Field } from '../../components/Field.tsx';

type Status = { username: string; set: boolean; enabled: boolean };

/**
 * The hidden summary account (owner only). Signing in with it shows reduced sales and expenses on
 * screen and nothing else. The password is set here and kept only as a hash.
 */
export function SummaryAccountTab() {
  const { t, run, toast } = useApp();
  const [st, setSt] = useState<Status | null>(null);
  const [pw, setPw] = useState({ password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    run('summary.status', {}).then(setSt, () => setSt(null));
  }, [run]);

  const save = async (patch: { password?: string; enabled?: boolean }) => {
    setError(null);
    try {
      setSt(await run('summary.save', patch));
      toast(t('common.saved'), 'success');
      setPw({ password: '', confirm: '' });
    } catch {
      /* shown as a toast */
    }
  };

  if (!st) return <div className="panel"><p className="muted">{t('common.loading')}</p></div>;

  return (
    <div className="panel">
      <header className="panel-head">
        <h2>{t('sum.heading')}</h2>
        <p className="muted">{t('sum.help')}</p>
      </header>
      <dl className="facts">
        <dt>{t('login.username')}</dt>
        <dd><code>{st.username}</code></dd>
        <dt>{t('users.status')}</dt>
        <dd>
          <span className={st.set && st.enabled ? 'pill pill-ok' : 'pill'}>
            {!st.set ? t('sum.notSet') : st.enabled ? t('common.active') : t('common.inactive')}
          </span>
        </dd>
      </dl>
      <form
        className="form-narrow"
        onSubmit={(e) => {
          e.preventDefault();
          if (pw.password !== pw.confirm) return setError(t('sum.differ'));
          void save({ password: pw.password });
        }}
      >
        <Field label={st.set ? t('sum.newPassword') : t('sum.password')} hint={t('sum.passwordHint')}>
          <input className="input" type="password" autoComplete="new-password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
        </Field>
        <Field label={t('sum.confirm')}>
          <input className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={pw.password.length < 8}>{st.set ? t('sum.change') : t('sum.set')}</button>
          {st.set && (
            <button type="button" className="btn" onClick={() => void save({ enabled: !st.enabled })}>
              {st.enabled ? t('sum.turnOff') : t('sum.turnOn')}
            </button>
          )}
        </div>
      </form>
      <p className="field-hint">{t('sum.viewOnly')}</p>
    </div>
  );
}
