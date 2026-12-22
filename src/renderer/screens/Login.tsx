import { useEffect, useState } from 'react';
import { useApp } from '../AppContext.tsx';
import { CodePad } from '../components/CodePad.tsx';
import { Icon } from '../components/Icon.tsx';
import { callRaw } from '../api.ts';
import { Modal } from '../components/Modal.tsx';
import { AssafButton } from './stores.tsx';
import { CodeInput, Field } from '../components/Field.tsx';

export function StoreMark({ size = 'lg' }: { size?: 'lg' | 'sm' }) {
  const { status, language } = useApp();
  const name = (language === 'ar' ? status.settings.store.nameAr : status.settings.store.name) || status.settings.store.name || status.settings.store.nameAr;
  return (
    <div className={`store-mark store-mark-${size}`}>
      {status.logoDataUrl ? (
        <img src={status.logoDataUrl} alt="" className="store-logo" />
      ) : (
        <span className="store-initial" aria-hidden="true">{name.trim().charAt(0) || '·'}</span>
      )}
      <span className="store-name">{name}</span>
    </div>
  );
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function Login() {
  const { t, setStatus, errorText, language, setLanguage, status } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const now = useClock();
  const locale = language === 'ar' ? (status.settings.region.digits === 'arabic' ? 'ar-JO' : 'ar-JO-u-nu-latn') : 'en-GB';

  return (
    <div className="gate">
      <aside className="gate-brand">
        <div className="selvedge" aria-hidden="true" />
        <div className="gate-brand-inner">
          <StoreMark />
          <div className="gate-time">
            <span className="gate-clock">{now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
            <span className="gate-date">{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          </div>
        </div>
      </aside>
      <main className="gate-panel">
        <div className="login-card">
          <div className="login-head">
            <h1>{t('login.enterCode')}</h1>
            <button type="button" className="btn btn-ghost" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
              <Icon name="globe" size={18} />
              {t('nav.switchLanguage')}
            </button>
          </div>
          <p className="form-error login-error" role="alert">{error ?? ' '}</p>
          <CodePad
            allowText
            submitLabel={t('login.signIn')}
            onSubmit={async (username, code) => {
              const r = await callRaw('auth.login', { username, code });
              if (r.ok) {
                setError(null);
                setStatus(r.data);
              } else {
                setError(errorText(r.error));
              }
            }}
          />
          <button type="button" className="link-btn login-forgot" onClick={() => setForgot(true)}>{t('login.forgot')}</button>
          <div className="gate-other">
            <AssafButton variant="gate" />
          </div>
        </div>
      </main>
      {forgot && <ForgotUsername onClose={() => setForgot(false)} />}
    </div>
  );
}

/** Type your PIN to see your username (only when exactly one person has that PIN). */
function ForgotUsername({ onClose }: { onClose(): void }) {
  const { t, errorText } = useApp();
  const [pin, setPin] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const look = async () => {
    const r = await callRaw('auth.usernameFor', { code: pin });
    setPin('');
    if (r.ok) {
      setError(null);
      setFound(r.data.username);
    } else {
      setFound(null);
      setError(r.error.code === 'invalid_code' ? t('login.forgotNone') : errorText(r.error));
    }
  };
  return (
    <Modal
      title={t('login.forgot')}
      size="sm"
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>{t('common.close')}</button><button type="button" className="btn btn-primary" disabled={pin.length < 4} onClick={() => void look()}>{t('login.forgotShow')}</button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); if (pin.length >= 4) void look(); }}>
        <Field label={t('login.pin')} hint={t('login.forgotHelp')}>
          <CodeInput value={pin} onChange={setPin} />
        </Field>
      </form>
      {found && <p className="login-found">{t('login.forgotYours')} <code dir="auto">{found}</code></p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>
  );
}
