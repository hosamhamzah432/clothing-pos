import { useState } from 'react';
import type { StoreId } from '../../shared/stores.ts';
import { callRaw, switchStore } from '../api.ts';
import { useApp } from '../AppContext.tsx';
import { CodePad } from '../components/CodePad.tsx';
import { Field } from '../components/Field.tsx';
import { Icon } from '../components/Icon.tsx';
import { Modal } from '../components/Modal.tsx';
import { cartBusy, setCartBusy } from './sell/cartState.ts';
import { clearReturnRequest } from './sell/returnRequest.ts';

export const ASSAF_LOGO = './assaf-logo.png';

/** Switching shop: warns when a sale is in progress, then opens the other shop (Assaf Sport straight to its till). */
export function useStoreSwitch() {
  const { setStatus, toast, errorText } = useApp();
  const [asking, setAsking] = useState<StoreId | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async (to: StoreId) => {
    setBusy(true);
    // Nothing waiting at one shop's till is carried to the other.
    clearReturnRequest();
    setCartBusy(false);
    try {
      const r = await switchStore(to);
      if (!r.ok) return toast(errorText(r.error), 'error');
      let next = r.data;
      if (to === 'assaf' && !next.setupNeeded && !next.session) {
        const opened = await callRaw('auth.counterLogin', undefined);
        if (opened.ok) next = opened.data;
      }
      setStatus(next);
    } finally {
      setBusy(false);
    }
  };

  const request = (to: StoreId) => (cartBusy() ? setAsking(to) : void go(to));
  const confirm = asking ? <LeaveSaleDialog to={asking} onCancel={() => setAsking(null)} onGo={() => { const to = asking; setAsking(null); void go(to); }} /> : null;
  return { request, busy, confirm };
}

function LeaveSaleDialog({ to, onCancel, onGo }: { to: StoreId; onCancel(): void; onGo(): void }) {
  const { t } = useApp();
  return (
    <Modal
      title={t('st2.leaveTitle')}
      size="sm"
      onClose={onCancel}
      footer={<><button type="button" className="btn" onClick={onCancel}>{t('st2.stay')}</button><button type="button" className="btn btn-danger" onClick={onGo}>{t('st2.leave')}</button></>}
    >
      <p>{t(to === 'assaf' ? 'st2.leaveToAssaf' : 'st2.leaveToHosam')}</p>
    </Modal>
  );
}

/** The Assaf Sport logo as a button (Hosam Fashion's sign-in screen and side bar). */
export function AssafButton({ variant }: { variant: 'gate' | 'rail' }) {
  const { t } = useApp();
  const sw = useStoreSwitch();
  return (
    <>
      <button type="button" className={`assaf-switch assaf-switch-${variant}`} onClick={() => sw.request('assaf')} disabled={sw.busy} title={t('st2.openAssaf')}>
        <img src={ASSAF_LOGO} alt="" />
        <span>
          <strong>{variant === 'rail' ? 'Assaf Sport' : 'Assaf Sport · عساف سبورت'}</strong>
          <small>{variant === 'rail' ? 'عساف سبورت' : t('st2.openAssaf')}</small>
        </span>
      </button>
      {sw.confirm}
    </>
  );
}

/** Back to Hosam Fashion (its sign-in screen). */
export function HosamButton({ className = 'rail-item' }: { className?: string }) {
  const { t } = useApp();
  const sw = useStoreSwitch();
  return (
    <>
      <button type="button" className={className} onClick={() => sw.request('hosam')} disabled={sw.busy}>
        <Icon name="store" />
        <span>{t('st2.toHosam')}</span>
      </button>
      {sw.confirm}
    </>
  );
}

/** Assaf Sport's brand: the logo with its name in both languages, on every Assaf Sport page. */
export function AssafMark({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <div className={`assaf-mark assaf-mark-${size}`}>
      <img src={ASSAF_LOGO} alt="Assaf Sport" />
      <span className="assaf-names">
        <strong>ASSAF SPORT</strong>
        <span lang="ar" dir="rtl">عساف سبورت</span>
      </span>
    </div>
  );
}

/** Assaf Sport when nobody is at the till yet: open it, or the owner signs in fully. */
export function AssafGate() {
  const { t, setStatus, errorText, language, setLanguage } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState(false);
  const open = async () => {
    const r = await callRaw('auth.counterLogin', undefined);
    if (r.ok) setStatus(r.data);
    else setError(errorText(r.error));
  };
  return (
    <div className="gate gate-assaf">
      <aside className="gate-brand">
        <div className="selvedge" aria-hidden="true" />
        <div className="gate-brand-inner">
          <AssafMark size="lg" />
          <p className="gate-tag">{t('st2.tagline')}</p>
        </div>
      </aside>
      <main className="gate-panel">
        <div className="login-card">
          <div className="login-head">
            <h1>{language === 'ar' ? 'عساف سبورت' : 'Assaf Sport'}</h1>
            <button type="button" className="btn btn-ghost" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
              <Icon name="globe" size={18} />
              {t('nav.switchLanguage')}
            </button>
          </div>
          <button type="button" className="btn btn-primary btn-xl" onClick={() => void open()} autoFocus>{t('st2.openTill')}</button>
          <p className="form-error login-error" role="alert">{error ?? ' '}</p>
          {owner ? (
            <CodePad
              defaultUsername="owner"
              submitLabel={t('login.signIn')}
              onSubmit={async (username, code) => {
                const r = await callRaw('auth.login', { username, code });
                if (r.ok) setStatus(r.data);
                else setError(errorText(r.error));
              }}
            />
          ) : (
            <button type="button" className="link-btn login-forgot" onClick={() => setOwner(true)}>{t('st2.ownerSignIn')}</button>
          )}
          <div className="gate-other">
            <HosamButton className="btn btn-ghost" />
          </div>
        </div>
      </main>
    </div>
  );
}

/** Assaf Sport's first run: its name, phone, language and the owner PIN. */
export function AssafSetup() {
  const { t, setStatus, errorText, language, setLanguage } = useApp();
  const [d, setD] = useState({ storeName: 'Assaf Sport', storeNameAr: 'عساف سبورت', phone: '', pin: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinOk = /^\d{4,8}$/.test(d.pin);
  const save = async () => {
    if (!pinOk) return setError(t('st2.pinFormat'));
    if (d.pin !== d.confirm) return setError(t('setup.codesDiffer'));
    setBusy(true);
    const r = await callRaw('setup.counter', { storeName: d.storeName, storeNameAr: d.storeNameAr, phone: d.phone, language, ownerCode: d.pin });
    setBusy(false);
    if (r.ok) setStatus(r.data);
    else setError(errorText(r.error));
  };
  const digits = (v: string) => v.replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/\D/g, '').slice(0, 8);
  return (
    <div className="gate gate-assaf">
      <aside className="gate-brand">
        <div className="selvedge" aria-hidden="true" />
        <div className="gate-brand-inner">
          <AssafMark size="lg" />
          <p className="gate-tag">{t('st2.setupTag')}</p>
        </div>
      </aside>
      <main className="gate-panel">
        <form className="login-card setup-card" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="login-head">
            <h1>{t('st2.setupTitle')}</h1>
            <button type="button" className="btn btn-ghost" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
              <Icon name="globe" size={18} />
              {t('nav.switchLanguage')}
            </button>
          </div>
          <Field label={t('setup.storeName')}><input className="input" value={d.storeName} onChange={(e) => setD({ ...d, storeName: e.target.value })} /></Field>
          <Field label={t('setup.storeNameAr')}><input className="input" dir="rtl" value={d.storeNameAr} onChange={(e) => setD({ ...d, storeNameAr: e.target.value })} /></Field>
          <Field label={t('setup.phone')}><input className="input" dir="ltr" inputMode="tel" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
          <Field label={t('st2.ownerPin')} hint={t('st2.ownerPinHint')}>
            <input className="input input-code" type="password" inputMode="numeric" value={d.pin} onChange={(e) => setD({ ...d, pin: digits(e.target.value) })} />
          </Field>
          <Field label={t('users.confirmCode')}>
            <input className="input input-code" type="password" inputMode="numeric" value={d.confirm} onChange={(e) => setD({ ...d, confirm: digits(e.target.value) })} />
          </Field>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary btn-xl" disabled={busy || !pinOk || !d.confirm}>{t('st2.setupGo')}</button>
          <div className="gate-other">
            <HosamButton className="btn btn-ghost" />
          </div>
        </form>
      </main>
    </div>
  );
}
