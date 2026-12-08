// The contract between the screen (renderer) and the main process.
import type { ActionKey, Level } from './permissions.ts';
import type {
  AppSettings,
  AppStatus,
  AuditRow,
  Language,
  RoleRow,
  Session,
  SettingsKey,
  SpecialCodeStatus,
  UserRow,
} from './types.ts';

/** Any request may carry an approval code when the action needs one. */
export interface WithApproval {
  approvalCode?: string | null;
}

export interface ApiMethods {
  'app.status': { args: void; result: AppStatus };
  'setup.run': {
    args: { storeName: string; storeNameAr: string; phone: string; language: Language; adminName: string; adminCode: string };
    result: AppStatus;
  };
  'auth.login': { args: { code: string }; result: AppStatus };
  'auth.logout': { args: void; result: AppStatus };
  'access.levels': { args: { actions: ActionKey[] }; result: Record<string, Level> };

  'settings.update': { args: WithApproval & { key: SettingsKey; value: AppSettings[SettingsKey] }; result: AppSettings };
  'settings.chooseLogo': { args: WithApproval; result: { logoDataUrl: string | null } };
  'settings.removeLogo': { args: WithApproval; result: { logoDataUrl: null } };

  'users.list': { args: WithApproval; result: UserRow[] };
  'users.create': {
    args: WithApproval & { name: string; roleId: number; language: Language; commissionBp: number; code: string };
    result: UserRow[];
  };
  'users.update': {
    args: WithApproval & { id: number; name: string; roleId: number; language: Language; commissionBp: number; isActive: boolean };
    result: UserRow[];
  };
  'users.changeCode': { args: WithApproval & { id: number; code: string }; result: UserRow[] };

  'roles.list': { args: WithApproval; result: RoleRow[] };
  'roles.create': { args: WithApproval & { nameEn: string; nameAr: string; copyFromRoleId: number | null }; result: RoleRow[] };
  'roles.rename': { args: WithApproval & { id: number; nameEn: string; nameAr: string }; result: RoleRow[] };
  'roles.delete': { args: WithApproval & { id: number }; result: RoleRow[] };
  'roles.setLevel': { args: WithApproval & { roleId: number; action: ActionKey; level: Level }; result: RoleRow[] };

  'special.list': { args: WithApproval; result: SpecialCodeStatus[] };
  'special.save': {
    args: WithApproval & { kind: 'privacy' | 'duress'; code: string | null; enabled: boolean; config?: { displayPct: number } };
    result: SpecialCodeStatus[];
  };
  'special.remove': { args: WithApproval & { kind: 'privacy' | 'duress' }; result: SpecialCodeStatus[] };

  'audit.list': {
    args: WithApproval & { from?: string; to?: string; userId?: number; actionPrefix?: string; limit?: number; offset?: number };
    result: { rows: AuditRow[]; total: number };
  };

  'session.touch': { args: void; result: { session: Session | null } };
}

export type ApiMethod = keyof ApiMethods;
export type ApiArgs<M extends ApiMethod> = ApiMethods[M]['args'];
export type ApiReturn<M extends ApiMethod> = ApiMethods[M]['result'];
