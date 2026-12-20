import { useState } from 'react';
import type { Language } from '../../shared/types.ts';
import { useApp } from '../AppContext.tsx';
import { CodeInput, Field } from '../components/Field.tsx';

export function Setup() {
  const { t, run, setStatus, setLanguage, language } = useApp();
  const [step, setStep] = useState<1 | 2>(1);
  const [store, setStore] = useState({ storeName: '', storeNameAr: '', phone: '', language: language as Language });
  const [admin, setAdmin] = useState({ adminName: '', adminUsername: '', adminCode: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const next = () => {
    if (!store.storeName.trim() && !store.storeNameAr.trim()) return setError(t('setup.nameRequired'));
    setError(null);
    setStep(2);
  };

  const finish = async () => {
    if (admin.adminCode !== admin.confirm) return setError(t('setup.codesDiffer'));
    setError(null);
    setBusy(true);
    try {
      setStatus(await run('setup.run', { ...store, adminName: admin.adminName, adminUsername: admin.adminUsername.trim() || undefined, adminCode: admin.adminCode }));
    } catch {
      /* shown as a toast */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate">
      <aside className="gate-brand">
        <div className="selvedge" aria-hidden="true" />
        <div className="gate-brand-inner">
          <p className="gate-kicker">{t('app.name')}</p>
          <h1 className="gate-title">{t('setup.welcome')}</h1>
          <p className="gate-sub">{t('setup.intro')}</p>
          <ol className="steps">
            <li className={step === 1 ? 'current' : 'done'}>{t('setup.storeStep')}</li>
            <li className={step === 2 ? 'current' : ''}>{t('setup.adminStep')}</li>
          </ol>
        </div>
      </aside>
      <main className="gate-panel">
        <form
          className="form-card"
          onSubmit={(e) => {
            e.preventDefault();
            if (step === 1) next();
            else void finish();
          }}
        >
          {step === 1 ? (
            <>
              <Field label={t('setup.storeName')}>
                <input className="input" dir="ltr" value={store.storeName} onChange={(e) => setStore({ ...store, storeName: e.target.value })} autoFocus />
              </Field>
              <Field label={t('setup.storeNameAr')}>
                <input className="input" dir="rtl" value={store.storeNameAr} onChange={(e) => setStore({ ...store, storeNameAr: e.target.value })} />
              </Field>
              <Field label={t('setup.phone')}>
                <input className="input" dir="ltr" inputMode="tel" value={store.phone} onChange={(e) => setStore({ ...store, phone: e.target.value })} />
              </Field>
              <Field label={t('setup.language')}>
                <div className="segmented">
                  {(['en', 'ar'] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      className={store.language === l ? 'on' : ''}
                      onClick={() => {
                        setStore({ ...store, language: l });
                        setLanguage(l);
                      }}
                    >
                      {l === 'en' ? t('common.english') : t('common.arabic')}
                    </button>
                  ))}
                </div>
              </Field>
            </>
          ) : (
            <>
              <Field label={t('setup.adminName')}>
                <input className="input" value={admin.adminName} onChange={(e) => setAdmin({ ...admin, adminName: e.target.value })} autoFocus />
              </Field>
              <Field label={t('setup.adminUsername')} hint={t('setup.adminUsernameHint')}>
                <input
                  className="input"
                  dir="auto"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={admin.adminUsername}
                  placeholder={admin.adminName.trim().toLowerCase().replace(/\s+/g, '.')}
                  onChange={(e) => setAdmin({ ...admin, adminUsername: e.target.value.replace(/\s/g, '').toLowerCase().slice(0, 30) })}
                />
              </Field>
              <Field label={t('setup.adminCode')} hint={t('setup.adminCodeHint')}>
                <CodeInput value={admin.adminCode} onChange={(v) => setAdmin({ ...admin, adminCode: v })} />
              </Field>
              <Field label={t('setup.confirmCode')}>
                <CodeInput value={admin.confirm} onChange={(v) => setAdmin({ ...admin, confirm: v })} />
              </Field>
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            {step === 2 && (
              <button type="button" className="btn" onClick={() => setStep(1)}>
                {t('common.back')}
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {step === 1 ? t('common.next') : t('setup.finish')}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
