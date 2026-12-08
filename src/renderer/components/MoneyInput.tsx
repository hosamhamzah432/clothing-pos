import { useEffect, useState } from 'react';
import { formatMoney, parseMoney } from '../../shared/money.ts';
import { useApp } from '../AppContext.tsx';

/** Typed amounts ("12.5") become fils. Shows the store's decimal places when not editing. */
export function MoneyInput({ value, onChange, className = 'input', placeholder, ariaLabel }: {
  value: number | null;
  onChange(fils: number | null): void;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const { status } = useApp();
  const show = (v: number | null) => (v === null ? '' : formatMoney(v, status.settings.region.currency, { withSymbol: false }).replace(/,/g, ''));
  const [text, setText] = useState(show(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, editing]);
  return (
    <input
      className={`${className} input-money`}
      inputMode="decimal"
      dir="ltr"
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setEditing(true)}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = parseMoney(e.target.value);
        onChange(e.target.value.trim() === '' ? null : parsed !== null && parsed >= 0 ? parsed : value);
      }}
      onBlur={() => {
        setEditing(false);
        setText(show(value));
      }}
    />
  );
}
