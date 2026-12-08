import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

// Codes are 4–8 digits. Each is stored twice, neither reversible:
//  • code_lookup: HMAC-SHA256 with a per-install secret, so a code can be found in one query
//    and duplicates can be refused;
//  • code_hash: salted scrypt, used to confirm the match.

const SCRYPT_N = 16384;
const KEY_LEN = 32;

export function isValidCode(code: string): boolean {
  return /^\d{4,8}$/.test(code);
}

export function hashCode(code: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(code, salt, KEY_LEN, { N: SCRYPT_N, r: 8, p: 1 });
  return `scrypt$${SCRYPT_N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyCode(code: string, stored: string): boolean {
  const [scheme, n, saltB64, keyB64] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = scryptSync(code, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: 8,
    p: 1,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function codeLookup(secret: string, code: string): string {
  return createHmac('sha256', secret).update(code).digest('hex');
}

export function newSecret(): string {
  return randomBytes(32).toString('hex');
}
