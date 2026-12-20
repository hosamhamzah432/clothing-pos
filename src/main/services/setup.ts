import type { Db } from '../db/db.ts';
import type { Language } from '../../shared/types.ts';
import { DEFAULT_SETTINGS } from '../../shared/types.ts';
import { AppError, invalid } from './errors.ts';
import { SYSTEM_ACTOR, audit } from './audit.ts';
import { getRole, materializeDefaults } from './roles.ts';
import { createUser } from './users.ts';
import { getSettings, installSecret, updateSettings } from './settings.ts';

export function isSetupNeeded(db: Db): boolean {
  return (db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0) === 0;
}

export interface SetupInput {
  storeName: string;
  storeNameAr: string;
  phone: string;
  language: Language;
  adminName: string;
  adminCode: string;
  adminUsername?: string;
}

const BUILTIN_ROLES = [
  { key: 'admin', en: 'Admin', ar: 'المدير العام', admin: 1 },
  { key: 'manager', en: 'Manager', ar: 'مدير', admin: 0 },
  { key: 'sales_rep', en: 'Sales rep', ar: 'مندوب مبيعات', admin: 0 },
] as const;

/** First-run setup: store details, the three built-in roles, and the owner's admin account. */
export function runSetup(db: Db, input: SetupInput): void {
  if (!isSetupNeeded(db)) throw new AppError('conflict', 'This store is already set up.');
  if (input.language !== 'en' && input.language !== 'ar') throw invalid('Choose a language.');
  db.tx(() => {
    installSecret(db);
    for (const r of BUILTIN_ROLES) {
      db.run('INSERT OR IGNORE INTO roles (key, name_en, name_ar, is_builtin, is_admin) VALUES (?, ?, ?, 1, ?)', r.key, r.en, r.ar, r.admin);
      const role = db.get<{ id: number }>('SELECT id FROM roles WHERE key = ?', r.key);
      if (role) materializeDefaults(db, getRole(db, role.id)!);
    }
    updateSettings(db, SYSTEM_ACTOR, 'store', {
      ...DEFAULT_SETTINGS.store,
      name: input.storeName,
      nameAr: input.storeNameAr,
      phone: input.phone,
    });
    updateSettings(db, SYSTEM_ACTOR, 'region', { ...getSettings(db).region, language: input.language });
    const adminRole = db.get<{ id: number }>("SELECT id FROM roles WHERE key = 'admin'")!;
    const adminId = createUser(db, SYSTEM_ACTOR, {
      name: input.adminName,
      username: input.adminUsername,
      roleId: adminRole.id,
      language: input.language,
      commissionBp: 0,
      code: input.adminCode,
    });
    audit(db, { userId: adminId }, { action: 'setup.complete' });
  });
}
