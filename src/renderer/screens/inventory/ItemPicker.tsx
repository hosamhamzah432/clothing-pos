import { useEffect, useRef, useState } from 'react';
import type { StockRow } from '../../../shared/inventory.ts';
import { useApp } from '../../AppContext.tsx';
import { Icon } from '../../components/Icon.tsx';
import { localName, variantLabel } from './names.ts';

/** Scan a barcode (Enter) or type to search; choosing a result adds it. */
export function ItemPicker({ onPick, placeholder }: { onPick(row: StockRow): void; placeholder: string }) {
  const { t, run, language, money, num, toast } = useApp();
  const [text, setText] = useState('');
  const [results, setResults] = useState<StockRow[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const id = window.setTimeout(() => {
      run('inv.stock', { search: q, limit: 12 }, { quiet: true }).then((r) => { setResults(r.rows); setActive(0); }, () => setResults([]));
    }, 200);
    return () => window.clearTimeout(id);
  }, [run, text]);

  const pick = (row: StockRow) => {
    onPick(row);
    setText('');
    setResults([]);
    input.current?.focus();
  };

  const onEnter = async () => {
    const q = text.trim();
    if (!q) return;
    const exact = await run('inv.findBarcode', { barcode: q }, { quiet: true }).catch(() => null);
    if (exact) return pick(exact);
    if (results[active]) return pick(results[active]);
    toast(t('rcv.notFound', { code: q }), 'error');
  };

  return (
    <div className="picker">
      <div className="search">
        <Icon name="search" size={18} />
        <input
          ref={input}
          className="input"
          type="search"
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void onEnter(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Escape') setResults([]);
          }}
          autoFocus
        />
      </div>
      {results.length > 0 && (
        <ul className="picker-results" role="listbox">
          {results.map((r, i) => (
            <li key={r.variantId} role="option" aria-selected={i === active}>
              <button type="button" className={i === active ? 'picker-row on' : 'picker-row'} onMouseEnter={() => setActive(i)} onClick={() => pick(r)}>
                <span className="strong">{localName(r, language)}</span>
                <span>{variantLabel(r)}</span>
                <span className="mono muted">{r.barcode}</span>
                <span className="num">{money(r.priceFils)}</span>
                <span className="num muted">{num(r.qtyOnHand)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
