import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../AppContext.tsx';
import { Icon } from './Icon.tsx';

interface Props {
  onSubmit(code: string): Promise<void> | void;
  submitLabel: string;
  disabled?: boolean;
  /** Listen to the physical keyboard too (only one keypad on screen should). */
  captureKeyboard?: boolean;
}

const MAX = 8;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Number pad for codes. Shows dots, never digits. Works with touch, mouse and keyboard. */
export function CodePad({ onSubmit, submitLabel, disabled, captureKeyboard = true }: Props) {
  const { t, num } = useApp();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const press = useCallback((d: string) => setCode((c) => (c.length < MAX ? c + d : c)), []);
  const back = useCallback(() => setCode((c) => c.slice(0, -1)), []);

  const submit = useCallback(async () => {
    if (code.length < 4 || busy || disabled) return;
    setBusy(true);
    try {
      await onSubmit(code);
    } finally {
      setCode('');
      setBusy(false);
    }
  }, [code, busy, disabled, onSubmit]);

  useEffect(() => {
    if (!captureKeyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const western = e.key.replace(/[٠-٩]/, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
      if (/^\d$/.test(western)) press(western);
      else if (e.key === 'Backspace') back();
      else if (e.key === 'Escape') setCode('');
      else if (e.key === 'Enter') void submit();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [captureKeyboard, press, back, submit]);

  return (
    <div className="codepad" aria-disabled={disabled || busy}>
      <div className="codepad-dots" aria-label={t('login.enterCode')} aria-live="polite">
        {Array.from({ length: Math.max(4, code.length) }, (_, i) => (
          <span key={i} className={i < code.length ? 'dot filled' : 'dot'} />
        ))}
      </div>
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
      <button type="button" className="btn btn-primary btn-xl" onClick={() => void submit()} disabled={code.length < 4 || busy || disabled}>
        {submitLabel}
      </button>
    </div>
  );
}
