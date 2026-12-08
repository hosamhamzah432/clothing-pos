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
import {
  deleteSizePreset,
  findByBarcode,
  getProduct,
  listCategories,
  listSizePresets,
  listStock,
  listSuppliers,
  priceChanges,
  saveCategory,
  saveProduct,
  saveSizePreset,
  saveSupplier,
  setCategoryActive,
  setProductActive,
} from './services/catalog.ts';
import { adjustStock, listMovements, receiveStock } from './services/stock.ts';
import { nextInternalBarcode } from './services/barcodes.ts';
import { applyCount, cancelCount, getCount, listCounts, scanCount, setCounted, startCount } from './services/counts.ts';
import { applyImport, exportItemsCsv, importChanges, previewImport } from './services/importExport.ts';

/** Things only the Electron shell can do (file dialogs, disk), injected so the API stays testable. */
export interface Platform {
  version: string;
  readLogoDataUrl(): string | null;
  chooseLogo(): Promise<string | null>;
  removeLogo(): void;
  /** Shows the system print dialog for an HTML page (barcode labels). */
  printHtml(html: string): Promise<boolean>;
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

      // ---------- Inventory ----------
      'inv.categories': (a) => {
        this.requireSession();
        return listCategories(db_, Boolean(a.includeArchived));
      },
      'inv.saveCategory': (a) => {
        const actor = this.guard('category.manage', a.approvalCode);
        saveCategory(db_, actor, a);
        return listCategories(db_, true);
      },
      'inv.setCategoryActive': (a) => {
        const actor = this.guard('category.manage', a.approvalCode);
        setCategoryActive(db_, actor, Number(a.id), Boolean(a.active));
        return listCategories(db_, true);
      },
      'inv.suppliers': () => {
        this.requireSession();
        return listSuppliers(db_);
      },
      'inv.saveSupplier': (a) => {
        const actor = this.guard('stock.receive', a.approvalCode);
        saveSupplier(db_, actor, a);
        return listSuppliers(db_);
      },
      'inv.sizePresets': () => {
        this.requireSession();
        return listSizePresets(db_);
      },
      'inv.saveSizePreset': (a) => {
        const actor = this.guard('product.create', a.approvalCode);
        saveSizePreset(db_, actor, a);
        return listSizePresets(db_);
      },
      'inv.deleteSizePreset': (a) => {
        const actor = this.guard('product.create', a.approvalCode);
        deleteSizePreset(db_, actor, String(a.id));
        return listSizePresets(db_);
      },
      'inv.stock': (a) => {
        const canSeeCost = this.canSeeCost();
        return { ...listStock(db_, a, canSeeCost), canSeeCost };
      },
      'inv.product': (a) => {
        const canSeeCost = this.canSeeCost();
        const product = getProduct(db_, Number(a.id), canSeeCost);
        if (!product) throw new AppError('not_found', 'Item not found.');
        return { product, canSeeCost };
      },
      'inv.generateBarcodes': (a) => {
        const s = this.requireSession();
        const can = (['product.create', 'product.edit'] as const).some((x) => sessionLevel(db_, s, x) !== 'denied');
        if (!can) throw new AppError('denied', 'You don’t have access to this.', { action: 'product.create' });
        const count = Math.trunc(Number(a.count));
        if (!(count >= 1 && count <= 300)) throw invalid('Generate between 1 and 300 barcodes at a time.');
        return db_.tx(() => Array.from({ length: count }, () => nextInternalBarcode(db_)));
      },
      'inv.findBarcode': (a) => findByBarcode(db_, String(a.barcode ?? ''), this.canSeeCost()) ?? null,
      'inv.saveProduct': (a) => {
        const id = a.id ? Number(a.id) : null;
        let actor = this.guard(id ? 'product.edit' : 'product.create', a.approvalCode);
        const canSeeCost = this.canSeeCost();
        if (id) {
          const changed = priceChanges(db_, id, a.product);
          if (changed.cost && canSeeCost) actor = { ...actor, ...this.approverOf('product.edit_cost', a.approvalCode) };
          if (changed.price) actor = { ...actor, ...this.approverOf('product.edit_price', a.approvalCode) };
        }
        return { id: saveProduct(db_, actor, id, a.product, { keepCost: !canSeeCost }) };
      },
      'inv.setProductActive': (a) => {
        const actor = this.guard('product.delete', a.approvalCode);
        setProductActive(db_, actor, Number(a.id), Boolean(a.active));
        return { id: Number(a.id) };
      },
      'inv.receive': (a) => {
        const actor = this.guard('stock.receive', a.approvalCode);
        return { purchaseId: receiveStock(db_, actor, a, { useCurrentCost: !this.canSeeCost() }) };
      },
      'inv.adjust': (a) => {
        const actor = this.guard('stock.adjust', a.approvalCode);
        return { qtyOnHand: adjustStock(db_, actor, a) };
      },
      'inv.movements': (a) => {
        this.requireSession();
        return listMovements(db_, Number(a.variantId));
      },
      'inv.exportCsv': (a) => {
        this.guard('inventory.export', a.approvalCode);
        return { csv: exportItemsCsv(db_, this.canSeeCost()) };
      },
      'inv.importPreview': (a) => {
        this.guard('inventory.import', a.approvalCode);
        return previewImport(db_, String(a.csv ?? ''));
      },
      'inv.importApply': (a) => {
        const csv = String(a.csv ?? '');
        let actor = this.guard('inventory.import', a.approvalCode);
        // Changing prices or costs of existing items needs the same permission as editing them by hand.
        const canSeeCost = this.canSeeCost();
        const changes = importChanges(db_, csv);
        if (changes.price) actor = { ...actor, ...this.approverOf('product.edit_price', a.approvalCode) };
        if (changes.cost && canSeeCost) actor = { ...actor, ...this.approverOf('product.edit_cost', a.approvalCode) };
        return applyImport(db_, actor, csv, { keepCost: !canSeeCost });
      },
      // ---------- Stock counts ----------
      'count.list': () => {
        const s = this.countAccess();
        return listCounts(db_, this.canSeeCost(), sessionLevel(db_, s, 'stock.count_apply') !== 'denied');
      },
      'count.get': (a) => {
        const s = this.countAccess();
        const canApply = sessionLevel(db_, s, 'stock.count_apply') !== 'denied';
        const filter = !canApply && a.filter === 'differences' ? 'all' : a.filter;
        return { ...getCount(db_, Number(a.id), { showCost: this.canSeeCost(), showExpected: canApply, filter }), canApply };
      },
      'count.start': (a) => {
        const actor = this.guard('stock.count_start', a.approvalCode);
        return { id: startCount(db_, actor, a) };
      },
      // Counting itself never asks for approval per scan: anyone who may take part in counts may scan.
      'count.scan': (a) => {
        const s = this.countAccess('stock.count_start');
        return { variantId: scanCount(db_, { userId: s.userId, mode: s.mode }, Number(a.id), String(a.barcode ?? '')) };
      },
      'count.set': (a) => {
        const s = this.countAccess('stock.count_start');
        setCounted(db_, { userId: s.userId, mode: s.mode }, Number(a.id), Number(a.variantId), a.qty === null ? null : Number(a.qty));
        return { ok: true as const };
      },
      'count.apply': (a) => {
        const actor = this.guard('stock.count_apply', a.approvalCode);
        applyCount(db_, actor, Number(a.id), { uncountedAsZero: Boolean(a.uncountedAsZero) });
        return { ok: true as const };
      },
      'count.cancel': (a) => {
        const actor = this.guard('stock.count_start', a.approvalCode);
        cancelCount(db_, actor, Number(a.id));
        return { ok: true as const };
      },

      'labels.print': async (a) => {
        this.guard('barcode.print_labels', a.approvalCode);
        const html = String(a.html ?? '');
        if (html.length > 5_000_000) throw invalid('Too many labels at once.');
        return { printed: await this.platform.printHtml(html) };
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

  /** For a second permission inside one request: returns the approver, if one was needed. */
  private approverOf(action: ActionKey, approvalCode?: string | null): { approverId?: number | null } {
    const a = this.guard(action, approvalCode);
    return a.approverId ? { approverId: a.approverId } : {};
  }

  /** People who may start or apply counts may see them. Privacy view may not (it can't write). */
  private countAccess(only?: ActionKey): Session {
    const s = this.requireSession();
    const actions: ActionKey[] = only ? [only] : ['stock.count_start', 'stock.count_apply'];
    if (!actions.some((x) => sessionLevel(this.db, s, x) !== 'denied')) {
      throw new AppError('denied', 'You don’t have access to this.', { action: actions[0] });
    }
    return s;
  }

  /** Cost prices are shown to people who can change them or see profit; never in privacy view. */
  private canSeeCost(): boolean {
    const s = this.requireSession();
    if (s.mode === 'privacy') return false;
    return sessionLevel(this.db, s, 'product.edit_cost') !== 'denied' || sessionLevel(this.db, s, 'report.view_profit') === 'allowed';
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
