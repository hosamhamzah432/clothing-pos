// Money is always an integer number of "fils": 1/1000 of the major currency unit.
// No floating-point amounts are ever stored or added.

export const FILS_PER_UNIT = 1000;

export interface CurrencyFormat {
  /** Decimal places shown to people (0–3). Storage precision is always 3. */
  decimals: number;
  symbol: string;
  symbolAr: string;
  symbolPosition: 'before' | 'after';
}

export const DEFAULT_CURRENCY: CurrencyFormat = {
  decimals: 3,
  symbol: 'JD',
  symbolAr: 'د.أ',
  symbolPosition: 'after',
};

export type Digits = 'western' | 'arabic';

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function toArabicDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)]);
}

export function toWesternDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => {
    const i = ARABIC_DIGITS.indexOf(d);
    return String(i >= 0 ? i : EASTERN_PERSIAN_DIGITS.indexOf(d));
  });
}

export function localizeDigits(text: string, digits: Digits): string {
  return digits === 'arabic' ? toArabicDigits(text) : text;
}

/**
 * Parses what a person typed ("1.5", "1,500", "١٫٥") into fils.
 * Returns null when the text is not a valid amount.
 */
export function parseMoney(input: string): number | null {
  let text = toWesternDigits(input.trim()).replace(/٫/g, '.').replace(/[\s,٬]/g, '');
  if (text === '') return null;
  let negative = false;
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  }
  const match = /^(\d*)(?:\.(\d{0,3}))?$/.exec(text);
  if (!match || (match[1] === '' && (match[2] ?? '') === '')) return null;
  const major = Number(match[1] || '0');
  const minor = Number((match[2] ?? '').padEnd(3, '0'));
  const value = major * FILS_PER_UNIT + minor;
  if (!Number.isSafeInteger(value)) return null;
  return negative ? -value : value;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Formats fils as "12.500 JD" (or Arabic digits and symbol when asked). */
export function formatMoney(
  fils: number,
  format: CurrencyFormat = DEFAULT_CURRENCY,
  opts: { language?: 'en' | 'ar'; digits?: Digits; withSymbol?: boolean; /** Show + on amounts above zero. */ signed?: boolean } = {},
): string {
  assertFils(fils);
  const decimals = Math.min(3, Math.max(0, Math.trunc(format.decimals)));
  const negative = fils < 0;
  const abs = Math.abs(fils);
  const step = 10 ** (3 - decimals);
  const rounded = Math.round(abs / step) * step;
  const major = Math.floor(rounded / FILS_PER_UNIT);
  const minor = rounded % FILS_PER_UNIT;
  let number = groupThousands(String(major));
  if (decimals > 0) {
    number += '.' + String(minor).padStart(3, '0').slice(0, decimals);
  }
  if (negative) number = '-' + number;
  else if (opts.signed && rounded > 0) number = '+' + number;
  number = localizeDigits(number, opts.digits ?? 'western');
  if (opts.withSymbol === false) return number;
  // In Arabic text a leading minus drifts to the far side of the number; a left-to-right mark keeps it in front.
  if ((negative || (opts.signed && rounded > 0)) && opts.language === 'ar') number = '\u200E' + number;
  const symbol = opts.language === 'ar' ? format.symbolAr : format.symbol;
  return format.symbolPosition === 'before' ? `${symbol} ${number}` : `${number} ${symbol}`;
}

export function assertFils(value: number): void {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`Money must be an integer number of fils, got ${value}`);
  }
}

/** Unit price × whole quantity. */
export function lineTotal(unitFils: number, qty: number): number {
  assertFils(unitFils);
  if (!Number.isSafeInteger(qty)) throw new TypeError('Quantity must be a whole number');
  return unitFils * qty;
}

/** pct% of an amount, rounded half away from zero. pct may have decimals (e.g. 12.5). */
export function percentOf(fils: number, pct: number): number {
  assertFils(fils);
  const raw = (fils * pct) / 100;
  return Math.sign(raw) * Math.round(Math.abs(raw));
}

export function sum(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    assertFils(v);
    total += v;
  }
  return total;
}
