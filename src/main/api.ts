import type { Db } from './db/db.ts';
import type { ApiArgs, ApiMethod, ApiReturn } from '../shared/api.ts';
import type { ApiResult, AppStatus, Session, SettingsKey } from '../shared/types.ts';
import { isActionKey, type ActionKey } from '../shared/permissions.ts';
import { AppError, invalid } from './services/errors.ts';
import { Auth } from './services/auth.ts';
import { guard, sessionLevel } from './services/access.ts';
import { getSettings, updateSettings } from './services/settings.ts';
import { isSetupNeeded, runSetup } from './services/setup.ts';
import { changeUserCode, createUser, listUsers, updateUser } from './services/users.ts';
import { createRole, deleteRole, listRoles, renameRole, setLevel } from './services/roles.ts';
import { listSpecialCodes, privacyPct, removeSpecialCode, saveSpecialCode } from './services/specialCodes.ts';
import { listAudit } from './services/audit.ts';

/** Things only the Electron shell can do (file dialogs, disk), injected so the API stays testable. */
export interface Platform {
  version: string;
  readLogoDataUrl(): string | null;
  chooseLogo(): Promise<string | null>;
  removeLogo(): void;
}

const SETTINGS_ACTION: Record<SettingsKey, ActionKey> = {
  store: 'settings.store',
  appearance: 'settings.theme',
  region: 'settings.language',
  security: 'settings.store',
};

type Handler<M extends ApiMethod> = (args: ApiArgs<M>) => ApiReturn<M> | Promise<ApiReturn<M>>;

export class Api {
  private session: Session | null = null;
  private lastActivity = 0;
  readonly auth: Auth;
  private readonly db: Db;
  private readonly platform: Platform;
  private readonly now: () => number;
  private readonly handlers: { [M in ApiMethod]: Handler<M> };

  constructor(db: Db, platform: Platform, opts: { now?: () => number } = {}) {
    this.db = db;
    this.platform = platform;
    this.now = opts.now ?? Date.now;
    this.auth = new Auth(db, { now: this.now });

    const db_ = db;
    this.handlers = {
      'app.status': () => {
        // Polled by the till; locks it when idle without counting the poll as activity.
        this.expireIfIdle();
        return this.status();
      },
      'setup.run': (a) => {
        runSetup(db_, a);
        return this.status();
      },
      'auth.login': (a) => {
        if (isSetupNeeded(db_)) throw new AppError('conflict', 'Finish setting up the store first.');
        if (this.session) this.auth.logout(this.session);
        this.session = this.auth.login(String(a.code ?? ''));
        this.lastActivity = this.now();
        return this.status();
      },
      'auth.logout': () => {
        if (this.session) this.auth.logout(this.session);
        this.session = null;
        return this.status();
      },
      'access.levels': (a) => {
        const s = this.requireSession();
        const out: Record<string, ReturnType<typeof sessionLevel>> = {};
        for (const action of a.actions ?? []) {
          if (isActionKey(action)) out[action] = sessionLevel(db_, s, action);
        }
        return out;
      },

      'settings.update': (a) => {
        const key = a.key;
        if (!(key in SETTINGS_ACTION)) throw invalid('Unknown setting.');
        const actor = this.guard(SETTINGS_ACTION[key], a.approvalCode);
        return updateSettings(db_, actor, key, a.value as never);
      },
      'settings.chooseLogo': async (a) => {
        this.guard('settings.store', a.approvalCode);
        return { logoDataUrl: await this.platform.chooseLogo() };
      },
      'settings.removeLogo': (a) => {
        this.guard('settings.store', a.approvalCode);
        this.platform.removeLogo();
        return { logoDataUrl: null };
      },

      'users.list': (a) => {
        this.guard('user.manage', a.approvalCode);
        return listUsers(db_);
      },
      'users.create': (a) => {
        const actor = this.guard('user.manage', a.approvalCode);
        createUser(db_, actor, a);
        return listUsers(db_);
      },
      'users.update': (a) => {
        const actor = this.guard('user.manage', a.approvalCode);
        updateUser(db_, actor, Number(a.id), a);
        return listUsers(db_);
      },
      'users.changeCode': (a) => {
        const actor = this.guard('user.manage', a.approvalCode);
        changeUserCode(db_, actor, Number(a.id), String(a.code ?? ''));
        return listUsers(db_);
      },

      'roles.list': (a) => {
        const s = this.requireSession();
        // Role names and levels are needed to manage staff or permissions. Each change is still
        // checked (and approved where needed) on its own request.
        const canSee = (['user.manage', 'permission.edit', 'role.manage'] as const).some(
          (x) => sessionLevel(db_, s, x) !== 'denied',
        );
        if (!canSee) this.guard('permission.edit', a.approvalCode);
        return listRoles(db_);
      },
      'roles.create': (a) => {
        const actor = this.guard('role.manage', a.approvalCode);
        createRole(db_, actor, a);
        return listRoles(db_);
      },
      'roles.rename': (a) => {
        const actor = this.guard('role.manage', a.approvalCode);
        renameRole(db_, actor, Number(a.id), a);
        return listRoles(db_);
      },
      'roles.delete': (a) => {
        const actor = this.guard('role.manage', a.approvalCode);
        deleteRole(db_, actor, Number(a.id));
        return listRoles(db_);
      },
      'roles.setLevel': (a) => {
        const actor = this.guard('permission.edit', a.approvalCode);
        setLevel(db_, actor, Number(a.roleId), a.action, a.level);
        return listRoles(db_);
      },

      'special.list': (a) => {
        this.guard('special_codes.manage', a.approvalCode);
        return listSpecialCodes(db_);
      },
      'special.save': (a) => {
        const actor = this.guard('special_codes.manage', a.approvalCode);
        saveSpecialCode(db_, actor, a.kind, { code: a.code || null, enabled: Boolean(a.enabled), config: a.config });
        return listSpecialCodes(db_);
      },
      'special.remove': (a) => {
        const actor = this.guard('special_codes.manage', a.approvalCode);
        removeSpecialCode(db_, actor, a.kind);
        return listSpecialCodes(db_);
      },

      'audit.list': (a) => {
        this.guard('audit.view', a.approvalCode);
        return listAudit(db_, a);
      },

      'session.touch': () => {
        this.expireIfIdle();
        if (this.session) this.lastActivity = this.now();
        return { session: this.session };
      },
    };
  }

  /** Locks the till when it has been idle longer than the configured time. */
  expireIfIdle(): void {
    if (!this.session) return;
    const minutes = getSettings(this.db).security.idleLockMinutes;
    if (minutes > 0 && this.now() - this.lastActivity > minutes * 60_000) {
      this.auth.logout(this.session);
      this.session = null;
    }
  }

  private requireSession(): Session {
    this.expireIfIdle();
    if (!this.session) throw new AppError('not_signed_in', 'Enter your code to continue.');
    this.lastActivity = this.now();
    return this.session;
  }

  private guard(action: ActionKey, approvalCode?: string | null) {
    return guard(this.db, this.auth, this.requireSession(), action, approvalCode);
  }

  status(): AppStatus {
    const session = this.session;
    return {
      setupNeeded: isSetupNeeded(this.db),
      settings: getSettings(this.db),
      session,
      logoDataUrl: this.platform.readLogoDataUrl(),
      privacyPct: session?.mode === 'privacy' ? privacyPct(this.db) : null,
      version: this.platform.version,
    };
  }

  async call<M extends ApiMethod>(method: M, args: ApiArgs<M>): Promise<ApiResult<ApiReturn<M>>> {
    const handler = this.handlers[method] as Handler<M> | undefined;
    if (!handler) return { ok: false, error: { code: 'not_found', message: `Unknown request: ${String(method)}` } };
    try {
      const data = await handler((args ?? {}) as ApiArgs<M>);
      return { ok: true, data };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, error: err.toShape() };
      console.error(`[api] ${String(method)} failed`, err);
      return { ok: false, error: { code: 'internal', message: 'Something went wrong. The details were saved in the log.' } };
    }
  }
}
