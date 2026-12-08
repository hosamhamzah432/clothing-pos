import type { Db } from '../db/db.ts';
import { codeLookup, hashCode, isValidCode } from '../security/codes.ts';
import { installSecret } from './settings.ts';
import { AppError, invalid } from './errors.ts';

/** Checks a new code's format and that no user or special code already uses it. */
export function prepareCode(db: Db, code: string, ignore: { userId?: number; specialKind?: string } = {}): {
  lookup: string;
  hash: string;
} {
  if (!isValidCode(code)) throw invalid('Codes must be 4 to 8 digits.');
  const lookup = codeLookup(installSecret(db), code);
  const user = db.get<{ id: number }>('SELECT id FROM users WHERE code_lookup = ?', lookup);
  const special = db.get<{ kind: string }>('SELECT kind FROM special_codes WHERE code_lookup = ?', lookup);
  if ((user && user.id !== ignore.userId) || (special && special.kind !== ignore.specialKind)) {
    throw new AppError('code_taken', 'That code is already in use. Choose a different one.');
  }
  return { lookup, hash: hashCode(code) };
}
