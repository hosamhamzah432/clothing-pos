import type { CurrencyFormat, Digits } from './money.ts';
import { DEFAULT_CURRENCY } from './money.ts';
import type { SalesSettings } from './sales.ts';
import { DEFAULT_SALES_SETTINGS } from './sales.ts';
import type { PrintSettings } from './receipt.ts';
import { DEFAULT_PRINT_SETTINGS } from './receipt.ts';
import type { ActionKey, Level } from './permissions.ts';
import type { WeekStart } from './reports.ts';

export type Language = 'en' | 'ar';
export type SessionMode = 'normal' | 'privacy' | 'duress';
export type SpecialCodeKind = 'privacy' | 'duress';

export interface Session {
  id: number;
  userId: number;
  userName: string;
  roleId: number;
  roleKey: string | null;
  roleNameEn: string;
  roleNameAr: string;
  isAdmin: boolean;
  mode: SessionMode;
  language: Language;
  startedAt: string;
}

export interface StoreInfo {
  name: string;
  nameAr: string;
  address: string;
  addressAr: string;
  phone: string;
  taxNumber: string;
}

export interface AppearanceSettings {
  themeId: string;
  /** Hex color that overrides the theme's accent, or null. */
  accent: string | null;
}

export interface RegionSettings {
  language: Language;
  digits: Digits;
  currency: CurrencyFormat;
  /** First day of the week in reports: 6 Saturday, 0 Sunday, 1 Monday. */
  weekStart: WeekStart;
}

export interface SecuritySettings {
  idleLockMinutes: number;
}

export interface AppSettings {
  store: StoreInfo;
  appearance: AppearanceSettings;
  region: RegionSettings;
  security: SecuritySettings;
  sales: SalesSettings;
  /** The receipt printer and how to reach it. */
  printer: Omit<PrintSettings, 'blocks' | 'language'>;
  /** What the receipt looks like. */
  receipt: Pick<PrintSettings, 'blocks' | 'language'>;
}

export type SettingsKey = keyof AppSettings;

export const DEFAULT_SETTINGS: AppSettings = {
  store: { name: '', nameAr: '', address: '', addressAr: '', phone: '', taxNumber: '' },
  appearance: { themeId: 'selvedge', accent: null },
  region: { language: 'en', digits: 'western', currency: DEFAULT_CURRENCY, weekStart: 6 },
  security: { idleLockMinutes: 5 },
  sales: DEFAULT_SALES_SETTINGS,
  printer: (({ blocks: _b, language: _l, ...rest }) => rest)(DEFAULT_PRINT_SETTINGS),
  receipt: { blocks: DEFAULT_PRINT_SETTINGS.blocks, language: DEFAULT_PRINT_SETTINGS.language },
};

export interface PrivacyConfig {
  /** Percent of real figures shown on screen in privacy view (1–100). */
  displayPct: number;
}

export interface SpecialCodeStatus {
  kind: SpecialCodeKind;
  isSet: boolean;
  isEnabled: boolean;
  config: PrivacyConfig | Record<string, never>;
}

export interface UserRow {
  id: number;
  name: string;
  roleId: number;
  roleKey: string | null;
  roleNameEn: string;
  roleNameAr: string;
  isAdmin: boolean;
  language: Language;
  commissionBp: number;
  isActive: boolean;
  lastLoginAt: string | null;
}

export interface RoleRow {
  id: number;
  key: string | null;
  nameEn: string;
  nameAr: string;
  isAdmin: boolean;
  isBuiltin: boolean;
  userCount: number;
  levels: Record<ActionKey, Level>;
}

export interface AuditRow {
  id: number;
  at: string;
  userId: number | null;
  userName: string | null;
  approverId: number | null;
  approverName: string | null;
  sessionMode: SessionMode | null;
  actionKey: string;
  entity: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  device: string;
}

export interface AppStatus {
  setupNeeded: boolean;
  settings: AppSettings;
  session: Session | null;
  logoDataUrl: string | null;
  privacyPct: number | null;
  version: string;
}

export interface ApiErrorShape {
  code:
    | 'invalid_input'
    | 'invalid_code'
    | 'code_taken'
    | 'locked'
    | 'not_signed_in'
    | 'denied'
    | 'approval_required'
    | 'approval_invalid'
    | 'not_found'
    | 'conflict'
    | 'password_needed'
    | 'wrong_password'
    | 'not_paired'
    | 'internal';
  message: string;
  action?: string;
  retryAfterMs?: number;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiErrorShape };
