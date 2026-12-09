import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { Language, Session, SessionMode } from '../../shared/types.ts';
import type { ActionKey } from '../../shared/permissions.ts';
import { codeLookup, hashCode, isValidCode, verifyCode } from '../security/codes.ts';
import { installSecret } from './settings.ts';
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

/** Phone PINs get their own lookup space, so a PIN never matches a till code's lookup. */
function phoneLookup(db: Db, pin: string): string {
  return codeLookup(installSecret(db), `phone:${pin}`);
}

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

  private findUser(code: string): UserAuthRow | undefined {
    const lookup = codeLookup(installSecret(this.db), code);
    const u = this.db.get<UserAuthRow>(`${SELECT_AUTH} WHERE u.code_lookup = ? AND u.is_active = 1`, lookup);
    return u && verifyCode(code, u.code_hash) ? u : undefined;
  }

  private findSpecial(code: string): SessionMode | undefined {
    const lookup = codeLookup(installSecret(this.db), code);
    const s = this.db.get<{ kind: 'privacy' | 'duress'; code_hash: string }>(
      'SELECT kind, code_hash FROM special_codes WHERE code_lookup = ? AND is_enabled = 1',
      lookup,
    );
    return s && verifyCode(code, s.code_hash) ? s.kind : undefined;
  }

  /** Phone sign-in: a separate 6–8 digit phone PIN (never a till code), always a normal session. */
  loginPhone(pin: string): Session {
    this.checkLock();
    if (!/^\d{6,8}$/.test(pin)) this.fail('login');
    const u = this.db.get<UserAuthRow & { phone_pin_hash: string }>(
      `${SELECT_AUTH.replace('u.code_hash', 'u.phone_pin_hash AS code_hash')} WHERE u.phone_pin_lookup = ? AND u.is_active = 1`,
      phoneLookup(this.db, pin),
    );
    if (!u || !verifyCode(pin, u.code_hash)) this.fail('login');
    return this.startSession(u, 'normal');
  }

  hasPhonePin(userId: number): boolean {
    return !!this.db.get<{ x: number }>('SELECT 1 AS x FROM users WHERE id = ? AND phone_pin_hash IS NOT NULL', userId);
  }

  /** Sets (or clears) the signed-in person's own phone PIN. It must not be their till code or anyone else's PIN. */
  setPhonePin(session: Session, pin: string | null): void {
    if (pin === null) {
      this.db.run('UPDATE users SET phone_pin_hash = NULL, phone_pin_lookup = NULL WHERE id = ?', session.userId);
      audit(this.db, { userId: session.userId, device: this.device }, { action: 'remote.phone_pin', entity: 'user', entityId: session.userId, after: { pin: 'removed' } });
      return;
    }
    if (!/^\d{6,8}$/.test(pin)) throw invalid('Use 6 to 8 digits.');
    const me = this.db.get<{ code_hash: string }>('SELECT code_hash FROM users WHERE id = ?', session.userId)!;
    if (verifyCode(pin, me.code_hash)) throw invalid('Use a different number from your till code.');
    // Not anyone's till code either (a PIN that opens the till would defeat the point).
    if (this.findUser(pin) || this.findSpecial(pin)) throw new AppError('code_taken', 'Choose another number.');
    const lookup = phoneLookup(this.db, pin);
    const taken = this.db.get<{ id: number }>('SELECT id FROM users WHERE phone_pin_lookup = ? AND id != ?', lookup, session.userId);
    if (taken) throw new AppError('code_taken', 'Choose another number.');
    this.db.run('UPDATE users SET phone_pin_hash = ?, phone_pin_lookup = ? WHERE id = ?', hashCode(pin), lookup, session.userId);
    audit(this.db, { userId: session.userId, device: this.device }, { action: 'remote.phone_pin', entity: 'user', entityId: session.userId, after: { pin: 'set' } });
  }

  /** Whether a sign-in still stands: the person is active, in the same role, and a special code is still on. */
  stillValid(session: Session): boolean {
    const u = this.db.get<{ is_active: number; role_id: number }>('SELECT is_active, role_id FROM users WHERE id = ?', session.userId);
    if (!u || u.is_active !== 1 || u.role_id !== session.roleId) return false;
    if (session.mode !== 'normal') {
      return !!this.db.get('SELECT 1 AS x FROM special_codes WHERE kind = ? AND is_enabled = 1', session.mode);
    }
    return true;
  }

  login(code: string): Session {
    this.checkLock();
    if (!isValidCode(code)) this.fail('login');

    let user = this.findUser(code);
    let mode: SessionMode = 'normal';
    if (!user) {
      const special = this.findSpecial(code);
      if (special) {
        mode = special;
        // Special codes open the app as the store's first active admin.
        user = this.db.get<UserAuthRow>(`${SELECT_AUTH} WHERE u.is_active = 1 AND r.is_admin = 1 ORDER BY u.id LIMIT 1`);
      }
    }
    if (!user) this.fail('login');
    return this.startSession(user, mode);
  }

  private startSession(user: UserAuthRow, mode: SessionMode): Session {
    return this.db.tx(() => {
      const { lastInsertRowid: sessionId } = this.db.run(
        'INSERT INTO sessions (user_id, mode, device) VALUES (?, ?, ?)',
        user.id,
        mode,
        this.device,
      );
      this.db.run(`UPDATE users SET last_login_at = ${NOW_SQL} WHERE id = ?`, user.id);
      const started = this.db.get<{ started_at: string }>('SELECT started_at FROM sessions WHERE id = ?', sessionId);
      audit(this.db, { userId: user.id, mode, device: this.device }, { action: `auth.login_${mode}`, entity: 'session', entityId: sessionId });
      if (mode === 'duress') {
        addAlert(this.db, 'duress', { sessionId, device: this.device });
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
      audit(this.db, { userId: session.userId, mode: session.mode, device: this.device }, { action: 'auth.logout', entity: 'session', entityId: session.id });
    });
  }

  /** Finds who a code belongs to (used to credit a sale to a sales rep). Wrong codes count toward the lockout. */
  identify(code: string): { id: number; name: string } {
    this.checkLock();
    if (!isValidCode(code)) this.fail('login');
    const user = this.findUser(code);
    if (!user) this.fail('login');
    return { id: user.id, name: user.name };
  }

  /** Confirms an approval code: it must belong to an active person whose role may do the action outright. */
  approve(code: string, action: ActionKey): { approverId: number; approverName: string } {
    this.checkLock();
    if (!isValidCode(code)) this.fail('approval');
    const user = this.findUser(code);
    if (!user) this.fail('approval');
    const level = roleLevel(this.db, { id: user.role_id, key: user.role_key, isAdmin: user.is_admin === 1 }, action);
    if (level !== 'allowed') {
      throw new AppError('approval_invalid', 'That person cannot approve this action.', { action });
    }
    return { approverId: user.id, approverName: user.name };
  }
}
