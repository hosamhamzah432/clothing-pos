import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, lineTotal, parseMoney, percentOf, sum, DEFAULT_CURRENCY } from '../../src/shared/money.ts';

test('parses typed amounts into fils', () => {
  assert.equal(parseMoney('1.5'), 1500);
  assert.equal(parseMoney('0.5'), 500);
  assert.equal(parseMoney('12'), 12000);
  assert.equal(parseMoney('1,250.750'), 1250750);
  assert.equal(parseMoney('.25'), 250);
  assert.equal(parseMoney('١٫٥'), 1500);
  assert.equal(parseMoney('-2'), -2000);
});

test('rejects bad amounts', () => {
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('abc'), null);
  assert.equal(parseMoney('1.2345'), null);
  assert.equal(parseMoney('.'), null);
  assert.equal(parseMoney('1.2.3'), null);
});

test('formats fils for people', () => {
  assert.equal(formatMoney(12500), '12.500 JD');
  assert.equal(formatMoney(1234567890), '1,234,567.890 JD');
  assert.equal(formatMoney(-500), '-0.500 JD');
  assert.equal(formatMoney(-500, DEFAULT_CURRENCY, { language: 'ar' }), '\u200E-0.500 د.أ', 'the minus stays in front of the number in Arabic');
  assert.equal(formatMoney(5000, DEFAULT_CURRENCY, { signed: true }), '+5.000 JD');
  assert.equal(formatMoney(5000, DEFAULT_CURRENCY, { language: 'ar', signed: true }), '\u200E+5.000 د.أ', 'so does the plus');
  assert.equal(formatMoney(0, DEFAULT_CURRENCY, { signed: true }), '0.000 JD');
  assert.equal(formatMoney(12500, { ...DEFAULT_CURRENCY, decimals: 2 }), '12.50 JD');
  assert.equal(formatMoney(12495, { ...DEFAULT_CURRENCY, decimals: 2 }), '12.50 JD');
  assert.equal(formatMoney(12500, { ...DEFAULT_CURRENCY, decimals: 0 }), '13 JD');
  assert.equal(formatMoney(12500, DEFAULT_CURRENCY, { language: 'ar', digits: 'arabic' }), '١٢.٥٠٠ د.أ');
  assert.equal(formatMoney(12500, { ...DEFAULT_CURRENCY, symbolPosition: 'before' }), 'JD 12.500');
});

test('money math stays in whole fils', () => {
  assert.equal(lineTotal(1500, 3), 4500);
  assert.equal(percentOf(10000, 30), 3000);
  assert.equal(percentOf(3333, 30), 1000);
  assert.equal(percentOf(-3335, 10), -334);
  assert.equal(sum([500, 1500, 2000]), 4000);
  assert.throws(() => lineTotal(1.5, 2));
  assert.throws(() => lineTotal(1500, 1.5));
});
