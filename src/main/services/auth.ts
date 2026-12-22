import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { Language, Session, SessionMode } from '../../shared/types.ts';
import type { ActionKey } from '../../shared/permissions.ts';
import { hashCode, isValidCode, verifyCode } from '../security/codes.ts';
import { getSummaryAccount, isSummaryLogin, normUsername } from './summary.ts';
import { AppError, invalid } from './errors.ts';
import { addAlert, audit } from './audit.ts';
import { roleLevel } from './roles.ts';

const FREE_ATTEMPTS = 5;
/** Wrong codes are counted over this window. A correct code does not clear them. */
const FAILURE_WINDOW_MS = 15 * 60_000;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

interface UserAuthRow {
  id: number;
  name: string;
  code_hash: string;
  language: Language;
  role_id: number;
  role_key: string | null;
  role_name_en: string;
  role_name_ar: string;
  is_admin: number;
}

/** Compared against when there is no PIN to check, so a miss takes as long as a hit. */
const DUMMY_HASH = hashCode('000000-not-a-pin');

const SELECT_AUTH = `
  SELECT u.id, u.name, u.code_hash, u.language, u.role_id, r.key AS role_key,
         r.name_en AS role_name_en, r.name_ar AS role_name_ar, r.is_admin
    FROM users u JOIN roles r ON r.id = u.role_id`;

export interface AuthOptions {
  now?: () => number;
  device?: 'till' | 'remote';
}

/**
 * Signing in by code, approvals, and the wrong-code lockout.
 * One instance per device (the till, or the remote server), so each has its own lockout.
 */
export class Auth {
  private failureTimes: number[] = [];
  private lockedUntil = 0;
  private readonly db: Db;
  private readonly now: () => number;
  private readonly device: 'till' | 'remote';

  constructor(db: Db, opts: AuthOptions = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.device = opts.device ?? 'till';
  }

  private checkLock(): void {
    const wait = this.lockedUntil - this.now();
    if (wait > 0) {
      throw new AppError('locked', 'Too many wrong codes. Try again shortly.', { retryAfterMs: wait });
    }
  }

  private fail(kind: 'login' | 'approval'): never {
    const now = this.now();
    this.failureTimes = this.failureTimes.filter((t) => now - t < FAILURE_WINDOW_MS);
    this.failureTimes.push(now);
    const count = this.failureTimes.length;
    audit(this.db, { userId: null, device: this.device }, { action: `auth.failed_${kind}`, after: { attempt: count } });
    if (count >= FREE_ATTEMPTS) {
      const lockMs = Math.min(BASE_LOCK_MS * 2 ** (count - FREE_ATTEMPTS), MAX_LOCK_MS);
      this.lockedUntil = now + lockMs;
      addAlert(this.db, 'failed_codes', { attempts: count, device: this.device });
      throw new AppError('locked', 'Too many wrong codes. Try again shortly.', { retryAfterMs: lockMs });
    }
    throw new AppError(kind === 'login' ? 'invalid_code' : 'approval_invalid', 'That code is not right.');
  }

  /**
   * Phone sign-in: the person picks their name, then types their own phone PIN (never a till code).
   * The PIN is only compared with that person's, so trying numbers reveals nothing about anyone else;
   * the same work is done whether or not the person exists, and people without phone access fail
   * exactly like a wrong PIN, before any sign-in is recorded.
   */
  loginPhone(userId: number, pin: string): Session {
    this.checkLock();
    const u = Number.isSafeInteger(userId)
      ? this.db.get<UserAuthRow & { phone_pin_hash: string | null }>(`${SELECT_AUTH.replace('u.code_hash', 'u.phone_pin_hash AS code_hash')} WHERE u.id = ? AND u.is_active = 1`, userId)
      : undefined;
    const ok = verifyCode(pin, u?.code_hash ?? DUMMY_HASH) && !!u?.code_hash && /^\d{6,8}$/.test(pin);
    if (!u || !ok) this.fail('login');
    if (roleLevel(this.db, { id: u.role_id, key: u.role_key, isAdmin: u.is_admin === 1 }, 'remote.view') !== 'allowed') this.fail('login');
    return this.startSession(u, 'normal');
  }

  hasPhonePin(userId: number): boolean {
    return !!this.db.get<{ x: number }>('SELECT 1 AS x FROM users WHERE id = ? AND phone_pin_hash IS NOT NULL', userId);
  }

  /**
   * Sets (or clears) the signed-in person's own phone PIN. It may not be their own till code (the only
   * code they know, so the check tells them nothing new). Any phone still signed in as them is signed out.
   */
  setPhonePin(session: Session, pin: string | null): void {
    if (pin !== null) {
      if (!/^\d{6,8}$/.test(pin)) throw invalid('Use 6 to 8 digits.');
      const me = this.db.get<{ code_hash: string }>('SELECT code_hash FROM users WHERE id = ?', session.userId)!;
      if (verifyCode(pin, me.code_hash)) throw invalid('Use a different number from your till code.');
    }
    this.db.tx(() => {
      this.db.run('UPDATE users SET phone_pin_hash = ? WHERE id = ?', pin === null ? null : hashCode(pin), session.userId);
      this.db.run(`UPDATE sessions SET ended_at = ${NOW_SQL} WHERE user_id = ? AND device = 'remote' AND ended_at IS NULL`, session.userId);
      audit(this.db, { userId: session.userId, device: this.device }, { action: 'remote.phone_pin', entity: 'user', entityId: session.userId, after: { pin: pin === null ? 'removed' : 'set' } });
    });
  }

  /** People who can sign in on a phone (for the name list there). */
  phonePeople(): { id: number; name: string }[] {
    return this.db
      .all<UserAuthRow & { phone_pin_hash: string }>(`${SELECT_AUTH.replace('u.code_hash', 'u.phone_pin_hash AS code_hash')} WHERE u.is_active = 1 AND u.phone_pin_hash IS NOT NULL ORDER BY u.name`)
      .filter((u) => roleLevel(this.db, { id: u.role_id, key: u.role_key, isAdmin: u.is_admin === 1 }, 'remote.view') === 'allowed')
      .map((u) => ({ id: u.id, name: u.name }));
  }

  /** Whether a sign-in still stands: not ended elsewhere, the person active and in the same role, the summary account still on. */
  stillValid(session: Session): boolean {
    const row = this.db.get<{ ended_at: string | null; is_active: number; role_id: number }>(
      'SELECT s.ended_at, u.is_active, u.role_id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?',
      session.id,
    );
    if (!row || row.ended_at !== null || row.is_active !== 1 || row.role_id !== session.roleId) return false;
    if (session.mode !== 'normal') {
      return session.mode === 'privacy' && !!getSummaryAccount(this.db)?.enabled;
    }
    return true;
  }

  /**
   * Sign-in with a username and PIN. The hidden summary account (username + password, set by the owner)
   * opens the reduced, view-only summary as the owner. Unknown names take as long as known ones.
   */
  login(username: string, code: string): Session {
    this.checkLock();
    const summary = isSummaryLogin(this.db, username, code);
    if (summary !== null) {
      if (!summary) this.fail('login');
      const owner = this.db.get<UserAuthRow>(`${SELECT_AUTH} WHERE u.is_active = 1 AND r.is_admin = 1 ORDER BY u.id LIMIT 1`);
      if (!owner) this.fail('login');
      return this.startSession(owner, 'privacy');
    }
    const user = isValidCode(code) ? this.findByUsername(username) : undefined;
    const ok = verifyCode(code, user?.code_hash ?? DUMMY_HASH);
    if (!user || !ok) this.fail('login');
    return this.startSession(user, 'normal');
  }

  /** Checks "username:pin" for an active staff member (never the summary account). */
  private checkCredentials(credentials: string): UserAuthRow | undefined {
    const text = String(credentials ?? '');
    const at = text.lastIndexOf(':');
    if (at <= 0) return undefined;
    const pin = text.slice(at + 1);
    const user = isValidCode(pin) ? this.findByUsername(text.slice(0, at)) : undefined;
    const ok = verifyCode(pin, user?.code_hash ?? DUMMY_HASH);
    return user && ok ? user : undefined;
  }

  /**
   * Finds the person a typed username belongs to. Forgiving about how it is typed: case, spaces,
   * dots and dashes don't matter, and the person's full name works too ("Hosam Hamzah" finds
   * hosam.hamzah). Only an unambiguous match counts.
   */
  private findByUsername(username: string): UserAuthRow | undefined {
    const u = normUsername(username);
    if (!u) return undefined;
    const exact = this.db.get<UserAuthRow>(`${SELECT_AUTH} WHERE lower(u.username) = ? AND u.is_active = 1`, u);
    if (exact) return exact;
    const key = looseKey(username);
    if (!key) return undefined;
    const all = this.db.all<UserAuthRow & { username: string }>(`${SELECT_AUTH.replace('SELECT u.id,', 'SELECT u.id, u.username,')} WHERE u.is_active = 1`);
    const byUsername = all.filter((x) => looseKey(x.username) === key);
    if (byUsername.length === 1) return byUsername[0];
    const byName = all.filter((x) => looseKey(x.name) === key);
    return byName.length === 1 ? byName[0] : undefined;
  }

  /**
   * "Forgot your username?": the PIN of exactly one active person shows that person's username.
   * Wrong PINs count toward the same lockout as sign-in. A PIN shared by two people shows nothing.
   */
  usernameFor(code: string): string {
    this.checkLock();
    if (!isValidCode(code)) this.fail('login');
    const all = this.db.all<{ id: number; username: string; code_hash: string }>('SELECT id, username, code_hash FROM users WHERE is_active = 1');
    const hits = all.filter((x) => verifyCode(code, x.code_hash));
    if (hits.length !== 1) this.fail('login');
    audit(this.db, { userId: hits[0].id, device: this.device }, { action: 'auth.username_hint', entity: 'user', entityId: hits[0].id });
    return hits[0].username;
  }

  /** Assaf Sport's counter: the till opens as this account without a username or PIN. */
  loginCounter(userId: number): Session {
    const user = this.db.get<UserAuthRow>(`${SELECT_AUTH} WHERE u.id = ? AND u.is_active = 1 AND r.is_admin = 0`, userId);
    if (!user) throw new AppError('conflict', 'The counter account is missing or switched off.');
    return this.startSession(user, 'normal');
  }

  private startSession(user: UserAuthRow, mode: SessionMode): Session {
    return this.db.tx(() => {
      const { lastInsertRowid: sessionId } = this.db.run(
        'INSERT INTO sessions (user_id, mode, device) VALUES (?, ?, ?)',
        user.id,
        mode,
        this.device,
      );
      const started = this.db.get<{ started_at: string }>('SELECT started_at FROM sessions WHERE id = ?', sessionId);
      // The summary view leaves no trace in the activity log or the owner's "last signed in".
      if (mode === 'normal') {
        this.db.run(`UPDATE users SET last_login_at = ${NOW_SQL} WHERE id = ?`, user.id);
        audit(this.db, { userId: user.id, mode, device: this.device }, { action: 'auth.login_normal', entity: 'session', entityId: sessionId });
      }
      return {
        id: sessionId,
        userId: user.id,
        userName: user.name,
        roleId: user.role_id,
        roleKey: user.role_key,
        roleNameEn: user.role_name_en,
        roleNameAr: user.role_name_ar,
        isAdmin: user.is_admin === 1,
        mode,
        language: user.language,
        startedAt: started?.started_at ?? new Date(this.now()).toISOString(),
      };
    });
  }

  logout(session: Session): void {
    this.db.tx(() => {
      this.db.run(`UPDATE sessions SET ended_at = ${NOW_SQL} WHERE id = ? AND ended_at IS NULL`, session.id);
      if (session.mode === 'normal') audit(this.db, { userId: session.userId, mode: session.mode, device: this.device }, { action: 'auth.logout', entity: 'session', entityId: session.id });
    });
  }

  /** Finds who a code belongs to (used to credit a sale to a sales rep). Wrong codes count toward the lockout. */
  identify(credentials: string): { id: number; name: string } {
    this.checkLock();
    const user = this.checkCredentials(credentials);
    if (!user) this.fail('login');
    return { id: user.id, name: user.name };
  }

  /** Confirms an approval code: it must belong to an active person whose role may do the action outright. */
  /** Approval is given by a manager or owner typing their username and PIN, sent as "username:pin". */
  approve(approval: string, action: ActionKey): { approverId: number; approverName: string } {
    this.checkLock();
    const user = this.checkCredentials(approval);
    if (!user) this.fail('approval');
    const level = roleLevel(this.db, { id: user.role_id, key: user.role_key, isAdmin: user.is_admin === 1 }, action);
    if (level !== 'allowed') {
      throw new AppError('approval_invalid', 'That person cannot approve this action.', { action });
    }
    return { approverId: user.id, approverName: user.name };
  }
}

/** A username or name reduced to letters and digits, lower case, for forgiving comparison. */
function looseKey(s: string): string {
  return String(s ?? '').toLowerCase().replace(/[\s.\-_]+/g, '');
}
