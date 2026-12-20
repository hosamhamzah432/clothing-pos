import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import { ACTIONS, LEVELS, OWNER_ONLY_ACTIONS, defaultLevel, isActionKey, type ActionKey, type Level } from '../../shared/permissions.ts';
import type { RoleRow } from '../../shared/types.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';

interface RoleDbRow {
  id: number;
  key: string | null;
  name_en: string;
  name_ar: string;
  is_admin: number;
  is_builtin: number;
  user_count: number;
}

export interface RoleInfo {
  id: number;
  key: string | null;
  isAdmin: boolean;
}

export function getRole(db: Db, roleId: number): RoleInfo | undefined {
  const r = db.get<{ id: number; key: string | null; is_admin: number }>(
    'SELECT id, key, is_admin FROM roles WHERE id = ?',
    roleId,
  );
  return r ? { id: r.id, key: r.key, isAdmin: r.is_admin === 1 } : undefined;
}

/** The level a role has for an action. Admin roles always have every action. */
export function roleLevel(db: Db, role: RoleInfo, action: ActionKey): Level {
  if (role.isAdmin) return 'allowed';
  if (OWNER_ONLY_ACTIONS.has(action)) return 'denied';
  const row = db.get<{ level: Level }>(
    'SELECT level FROM permissions WHERE role_id = ? AND action_key = ?',
    role.id,
    action,
  );
  return row?.level ?? defaultLevel(role.key, action);
}

export function listRoles(db: Db): RoleRow[] {
  const roles = db.all<RoleDbRow>(
    `SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id AND u.is_active = 1) AS user_count
       FROM roles r ORDER BY r.is_admin DESC, r.is_builtin DESC, r.id`,
  );
  return roles.map((r) => {
    const info: RoleInfo = { id: r.id, key: r.key, isAdmin: r.is_admin === 1 };
    const levels = {} as Record<ActionKey, Level>;
    for (const a of ACTIONS) levels[a.key] = roleLevel(db, info, a.key);
    return {
      id: r.id,
      key: r.key,
      nameEn: r.name_en,
      nameAr: r.name_ar,
      isAdmin: r.is_admin === 1,
      isBuiltin: r.is_builtin === 1,
      userCount: r.user_count,
      levels,
    };
  });
}

/** Writes an explicit level for every action so later default changes never alter a store's setup. */
export function materializeDefaults(db: Db, role: RoleInfo): void {
  if (role.isAdmin) return;
  for (const a of ACTIONS) {
    db.run(
      'INSERT OR IGNORE INTO permissions (role_id, action_key, level) VALUES (?, ?, ?)',
      role.id,
      a.key,
      defaultLevel(role.key, a.key),
    );
  }
}

function cleanName(value: unknown, label: string): string {
  const s = String(value ?? '').trim();
  if (!s) throw invalid(`${label} is required.`);
  if (s.length > 40) throw invalid(`${label} must be 40 characters or fewer.`);
  return s;
}

export function createRole(
  db: Db,
  actor: Actor,
  input: { nameEn: string; nameAr: string; copyFromRoleId?: number | null },
): number {
  const nameEn = cleanName(input.nameEn, 'English name');
  const nameAr = cleanName(input.nameAr || input.nameEn, 'Arabic name');
  return db.tx(() => {
    const { lastInsertRowid: id } = db.run('INSERT INTO roles (name_en, name_ar) VALUES (?, ?)', nameEn, nameAr);
    const source = input.copyFromRoleId ? getRole(db, input.copyFromRoleId) : undefined;
    for (const a of ACTIONS) {
      const level: Level = source ? roleLevel(db, source, a.key) : 'denied';
      db.run('INSERT INTO permissions (role_id, action_key, level) VALUES (?, ?, ?)', id, a.key, level);
    }
    audit(db, actor, { action: 'role.create', entity: 'role', entityId: id, after: { nameEn, nameAr, copyFrom: source?.id ?? null } });
    return id;
  });
}

export function renameRole(db: Db, actor: Actor, roleId: number, input: { nameEn: string; nameAr: string }): void {
  const nameEn = cleanName(input.nameEn, 'English name');
  const nameAr = cleanName(input.nameAr, 'Arabic name');
  db.tx(() => {
    const before = db.get<{ name_en: string; name_ar: string }>('SELECT name_en, name_ar FROM roles WHERE id = ?', roleId);
    if (!before) throw new AppError('not_found', 'Role not found.');
    db.run(`UPDATE roles SET name_en = ?, name_ar = ?, updated_at = ${NOW_SQL} WHERE id = ?`, nameEn, nameAr, roleId);
    audit(db, actor, { action: 'role.rename', entity: 'role', entityId: roleId, before, after: { name_en: nameEn, name_ar: nameAr } });
  });
}

export function deleteRole(db: Db, actor: Actor, roleId: number): void {
  db.tx(() => {
    const r = db.get<{ is_builtin: number; name_en: string }>('SELECT is_builtin, name_en FROM roles WHERE id = ?', roleId);
    if (!r) throw new AppError('not_found', 'Role not found.');
    if (r.is_builtin) throw new AppError('conflict', 'Built-in roles cannot be deleted.');
    const inUse = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE role_id = ?', roleId)?.n ?? 0;
    if (inUse > 0) throw new AppError('conflict', 'Move this role’s users to another role first.');
    db.run('DELETE FROM roles WHERE id = ?', roleId);
    audit(db, actor, { action: 'role.delete', entity: 'role', entityId: roleId, before: { name_en: r.name_en } });
  });
}

export function setLevel(db: Db, actor: Actor, roleId: number, action: string, level: Level): void {
  if (!isActionKey(action)) throw invalid('Unknown action.');
  if (!LEVELS.includes(level)) throw invalid('Unknown level.');
  db.tx(() => {
    const role = getRole(db, roleId);
    if (!role) throw new AppError('not_found', 'Role not found.');
    if (role.isAdmin) throw new AppError('conflict', 'The Admin role always has full access.');
    if (OWNER_ONLY_ACTIONS.has(action)) throw new AppError('conflict', 'Only the owner can do this.');
    const before = roleLevel(db, role, action);
    db.run(
      `INSERT INTO permissions (role_id, action_key, level) VALUES (?, ?, ?)
       ON CONFLICT(role_id, action_key) DO UPDATE SET level = excluded.level`,
      roleId,
      action,
      level,
    );
    audit(db, actor, { action: 'permission.edit', entity: 'role', entityId: roleId, before: { [action]: before }, after: { [action]: level } });
  });
}
