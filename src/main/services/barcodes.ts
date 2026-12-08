import type { Db } from '../db/db.ts';
import { getInternal, setInternal } from './settings.ts';

// In-store barcodes are EAN-13 numbers starting with 200: the range reserved for a store's own use,
// so they never clash with a manufacturer's barcode.
const PREFIX = '200';

export function ean13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/** Scanners send printable characters only. */
export function cleanBarcode(input: string): string | null {
  const code = String(input ?? '').trim();
  return /^[\x21-\x7E]{3,48}$/.test(code) ? code : null;
}

export function nextInternalBarcode(db: Db): string {
  let seq = getInternal<number>(db, 'barcode_seq') ?? 0;
  for (;;) {
    seq++;
    const body = PREFIX + String(seq).padStart(9, '0');
    const code = body + ean13CheckDigit(body);
    if (!db.get('SELECT 1 FROM product_variants WHERE barcode = ?', code)) {
      setInternal(db, 'barcode_seq', seq);
      return code;
    }
  }
}
