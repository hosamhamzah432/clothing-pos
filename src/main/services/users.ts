import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { Language, UserRow } from '../../shared/types.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { prepareCode } from './codes.ts';
import { getRole } from './roles.ts';
import { getSummaryAccount, normUsername } from './summary.ts';

interface UserDbRow {
  id: number;
  name: string;
  role_id: number;
  role_key: string | null;
  role_name_en: string;
  role_name_ar: string;
  is_admin: number;
  language: Language;
  commission_bp: number;
  is_active: number;
  last_login_at: string | null;
  username: string;
}

const SELECT_USER = `
  SELECT u.id, u.name, u.role_id, r.key AS role_key, r.name_en AS role_name_en, r.name_ar AS role_name_ar,
         r.is_admin, u.language, u.commission_bp, u.is_active, u.last_login_at, u.username
    FROM users u JOIN roles r ON r.id = u.role_id`;

function toRow(r: UserDbRow): UserRow {
  return {
    id: r.id,
    name: r.name,
    roleId: r.role_id,
    roleKey: r.role_key,
    roleNameEn: r.role_name_en,
    roleNameAr: r.role_name_ar,
    isAdmin: r.is_admin === 1,
    language: r.language,
    commissionBp: r.commission_bp,
    isActive: r.is_active === 1,
    lastLoginAt: r.last_login_at,
    username: r.username,
  };
}

export function listUsers(db: Db): UserRow[] {
  return db.all<UserDbRow>(`${SELECT_USER} ORDER BY u.is_active DESC, r.is_admin DESC, u.name`).map(toRow);
}

export function getUser(db: Db, id: number): UserRow | undefined {
  const r = db.get<UserDbRow>(`${SELECT_USER} WHERE u.id = ?`, id);
  return r ? toRow(r) : undefined;
}

function activeAdminCount(db: Db): number {
  return (
    db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1 AND r.is_admin = 1',
    )?.n ?? 0
  );
}

export interface UserInput {
  name: string;
  /** Optional: made from the name when left empty. */
  username?: string;
  roleId: number;
  language: Language;
  commissionBp: number;
}

function clean(input: UserInput) {
  const name = String(input.name ?? '').trim();
  if (!name) throw invalid('Name is required.');
  if (name.length > 60) throw invalid('Name must be 60 characters or fewer.');
  if (input.language !== 'en' && input.language !== 'ar') throw invalid('Language must be English or Arabic.');
  const commissionBp = Number(input.commissionBp ?? 0);
  if (!Number.isInteger(commissionBp) || commissionBp < 0 || commissionBp > 10000) {
    throw invalid('Commission must be between 0% and 100%.');
  }
  return { name, roleId: Number(input.roleId), language: input.language, commissionBp };
}

/** A sign-in name: lower case, no spaces. Must not clash with anyone else or the summary account. */
function cleanUsername(db: Db, raw: string | undefined, name: string, exceptId?: number): string {
  let u = normUsername(raw);
  const auto = !u;
  if (auto) u = name.trim().toLowerCase().replace(/\s+/g, '.').replace(/:/g, '').slice(0, 30) || 'user';
  if (!/^[^\s:]{1,30}$/u.test(u)) throw invalid('Usernames are up to 30 characters, without spaces.');
  const taken = (x: string) =>
    !!db.get('SELECT 1 AS x FROM users WHERE lower(username) = ? AND id <> ?', x, exceptId ?? -1) || getSummaryAccount(db)?.username === x;
  if (taken(u)) {
    if (!auto) throw new AppError('code_taken', 'That username is already taken.');
    let n = 2;
    while (taken(`${u}${n}`)) n++;
    u = `${u}${n}`;
  }
  return u;
}

export function createUser(db: Db, actor: Actor, input: UserInput & { code: string }): number {
  const v = clean(input);
  return db.tx(() => {
    if (!getRole(db, v.roleId)) throw invalid('Choose a role.');
    const { lookup, hash } = prepareCode(db, input.code);
    const username = cleanUsername(db, input.username, v.name);
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO users (name, username, role_id, code_lookup, code_hash, language, commission_bp) VALUES (?, ?, ?, ?, ?, ?, ?)',
      v.name,
      username,
      v.roleId,
      lookup,
      hash,
      v.language,
      v.commissionBp,
    );
    audit(db, actor, { action: 'user.create', entity: 'user', entityId: id, after: { ...v, username } });
    return id;
  });
}

export function updateUser(db: Db, actor: Actor, id: number, input: UserInput & { isActive: boolean }): void {
  const v = clean(input);
  db.tx(() => {
    const before = getUser(db, id);
    if (!before) throw new AppError('not_found', 'User not found.');
    const role = getRole(db, v.roleId);
    if (!role) throw invalid('Choose a role.');
    const losingAdmin = before.isAdmin && before.isActive && (!role.isAdmin || !input.isActive);
    if (losingAdmin && activeAdminCount(db) <= 1) {
      throw new AppError('conflict', 'At least one active admin is required.');
    }
    const username = input.username === undefined ? before.username : cleanUsername(db, input.username, v.name, id);
    db.run(
      `UPDATE users SET name = ?, username = ?, role_id = ?, language = ?, commission_bp = ?, is_active = ?, updated_at = ${NOW_SQL} WHERE id = ?`,
      v.name,
      username,
      v.roleId,
      v.language,
      v.commissionBp,
      input.isActive ? 1 : 0,
      id,
    );
    audit(db, actor, {
      action: 'user.update',
      entity: 'user',
      entityId: id,
      before: { name: before.name, username: before.username, roleId: before.roleId, language: before.language, commissionBp: before.commissionBp, isActive: before.isActive },
      after: { ...v, username, isActive: input.isActive },
    });
  });
}

export function changeUserCode(db: Db, actor: Actor, id: number, code: string): void {
  db.tx(() => {
    if (!getUser(db, id)) throw new AppError('not_found', 'User not found.');
    const { lookup, hash } = prepareCode(db, code, { userId: id });
    db.run(`UPDATE users SET code_lookup = ?, code_hash = ?, updated_at = ${NOW_SQL} WHERE id = ?`, lookup, hash, id);
    audit(db, actor, { action: 'user.change_code', entity: 'user', entityId: id });
  });
}
