// The hidden summary account: one username + password the owner sets inside the app. Signing in with it
// shows sales and expenses reduced (30% by default) on screen only: no items, cost, payroll, checks or
// exports, and nothing can be changed. It replaces the old privacy code; nothing about it is in the code.
import type { Db } from '../db/db.ts';
import { hashCode, verifyCode } from '../security/codes.ts';
import { audit, type Actor } from './audit.ts';
import { AppError, invalid } from './errors.ts';
import { getInternal, setInternal } from './settings.ts';

export const DEFAULT_SUMMARY_PCT = 30;

interface SummaryAccount {
  username: string;
  hash: string;
  enabled: boolean;
  pct: number;
}

export function normUsername(u: unknown): string {
  return String(u ?? '').trim().toLowerCase();
}

export function getSummaryAccount(db: Db): SummaryAccount | null {
  return getInternal<SummaryAccount>(db, 'summary_account') ?? null;
}

export function summaryStatus(db: Db): { username: string; set: boolean; enabled: boolean } {
  const a = getSummaryAccount(db);
  return { username: a?.username ?? 'hae004', set: !!a, enabled: !!a?.enabled };
}

export function saveSummaryAccount(db: Db, actor: Actor, input: { username?: string; password?: string | null; enabled?: boolean }): void {
  const a = getSummaryAccount(db);
  const username = normUsername(input.username ?? a?.username ?? 'hae004');
  if (!/^[^\s:]{3,30}$/.test(username)) throw invalid('Usernames are 3 to 30 characters, without spaces.');
  if (db.get('SELECT 1 AS x FROM users WHERE lower(username) = ?', username)) throw new AppError('code_taken', 'A member of staff already uses that username.');
  let hash = a?.hash;
  if (input.password !== undefined && input.password !== null) {
    const p = String(input.password);
    if (p.length < 8 || p.length > 100) throw invalid('Use a password of at least 8 characters.');
    hash = hashCode(p);
  }
  if (!hash) throw invalid('Set a password first.');
  setInternal(db, 'summary_account', { username, hash, enabled: input.enabled ?? a?.enabled ?? true, pct: a?.pct ?? DEFAULT_SUMMARY_PCT });
  audit(db, actor, { action: 'special_codes.manage', entity: 'summary_account', after: { changed: input.password ? 'password' : 'settings' } });
}

/** Whether a username + password open the summary view. */
export function isSummaryLogin(db: Db, username: string, password: string): boolean | null {
  const a = getSummaryAccount(db);
  if (!a || !a.enabled || normUsername(username) !== a.username) return null;
  return verifyCode(password, a.hash);
}

export function privacyPct(db: Db): number {
  const pct = getSummaryAccount(db)?.pct ?? DEFAULT_SUMMARY_PCT;
  return Number.isInteger(pct) && pct >= 1 && pct <= 100 ? pct : DEFAULT_SUMMARY_PCT;
}
