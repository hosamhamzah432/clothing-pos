import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../AppContext.tsx';
import { Icon } from './Icon.tsx';

interface Props {
  /** Called with the username and the PIN (or the summary account's password). */
  onSubmit(username: string, code: string): Promise<void> | void;
  submitLabel: string;
  disabled?: boolean;
  /** Letters may be typed in the secret too (the sign-in screen, for the summary account's password). */
  allowText?: boolean;
  /** Put the cursor in the username box when shown (default). */
  autoFocus?: boolean;
  /** Filled in to start with (Assaf Sport's owner is "owner"). */
  defaultUsername?: string;
}

const MAX = 100;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const western = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/**
 * Username and PIN. The PIN is never shown; it can be typed on the keyboard or tapped on the pad.
 * Used to sign in, to approve something and to credit a sale to a sales rep.
 */
export function CodePad({ onSubmit, submitLabel, disabled, allowText = false, autoFocus = true, defaultUsername = '' }: Props) {
  const { t, num } = useApp();
  const [username, setUsername] = useState(defaultUsername);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const userRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!autoFocus) return;
    // With the username already filled in, the PIN is next.
    (defaultUsername ? codeRef : userRef).current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus]);

  const clean = useCallback((v: string) => {
    const w = western(v);
    return (allowText ? w : w.replace(/\D/g, '')).slice(0, allowText ? MAX : 8);
  }, [allowText]);
  const press = useCallback((d: string) => {
    setCode((c) => clean(c + d));
    codeRef.current?.focus();
  }, [clean]);
  const back = useCallback(() => setCode((c) => c.slice(0, -1)), []);

  const ready = username.trim().length > 0 && code.length >= 4 && !busy && !disabled;
  const submit = useCallback(async () => {
    if (!ready) {
      if (!username.trim()) userRef.current?.focus();
      else codeRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await onSubmit(username.trim(), code);
    } finally {
      setCode('');
      setBusy(false);
      codeRef.current?.focus();
    }
  }, [ready, username, code, onSubmit]);

  return (
    <form
      className="codepad"
      aria-disabled={disabled || busy}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="field">
        <span className="field-label">{t('login.username')}</span>
        <input
          ref={userRef}
          className="input"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          dir="auto"
          value={username}
          disabled={disabled || busy}
          onChange={(e) => setUsername(e.target.value.slice(0, 60))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && username.trim()) {
              e.preventDefault();
              codeRef.current?.focus();
            }
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">{t('login.pin')}</span>
        <input
          ref={codeRef}
          className="input input-code"
          type="password"
          inputMode={allowText ? 'text' : 'numeric'}
          autoComplete="off"
          value={code}
          disabled={disabled || busy}
          onChange={(e) => setCode(clean(e.target.value))}
        />
      </label>
      <div className="codepad-keys">
        {KEYS.map((k) => (
          <button key={k} type="button" className="key" onClick={() => press(k)} disabled={disabled || busy}>
            {num(k)}
          </button>
        ))}
        <button type="button" className="key key-quiet" onClick={() => setCode('')} disabled={disabled || busy}>
          {t('login.clear')}
        </button>
        <button type="button" className="key" onClick={() => press('0')} disabled={disabled || busy}>
          {num('0')}
        </button>
        <button type="button" className="key key-quiet" onClick={back} aria-label={t('login.delete')} disabled={disabled || busy}>
          <Icon name="backspace" />
        </button>
      </div>
      <button type="submit" className="btn btn-primary btn-xl" disabled={!ready}>
        {submitLabel}
      </button>
    </form>
  );
}
