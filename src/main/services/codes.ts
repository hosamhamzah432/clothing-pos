import { randomBytes } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { hashCode, isValidCode, verifyCode } from '../security/codes.ts';
import { AppError, invalid } from './errors.ts';

/**
 * Checks a new PIN's format. PINs need not be unique now that everyone signs in with a username, so
 * choosing a PIN never reveals anyone else's. The old lookup column just gets a random unique value.
 */
export function prepareCode(db: Db, code: string, ignore: { userId?: number } = {}): {
  lookup: string;
  hash: string;
} {
  if (!isValidCode(code)) throw invalid('PINs must be 4 to 8 digits.');
  // A till PIN must never be the same number as that person's phone PIN (the phone PIN is typed on phones).
  if (ignore.userId !== undefined) {
    const pin = db.get<{ phone_pin_hash: string | null }>('SELECT phone_pin_hash FROM users WHERE id = ?', ignore.userId);
    if (pin?.phone_pin_hash && verifyCode(code, pin.phone_pin_hash)) throw new AppError('code_taken', 'Use a different PIN from your phone PIN.');
  }
  return { lookup: `u:${randomBytes(16).toString('hex')}`, hash: hashCode(code) };
}
