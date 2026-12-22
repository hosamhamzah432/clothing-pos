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
import { privacyPct, saveSummaryAccount, summaryStatus } from './services/summary.ts';
import { audit, listAudit } from './services/audit.ts';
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
import { addToStorage, adjustStock, bringIntoStore, listMovements, receiveStock, setStorageQty } from './services/stock.ts';
import { addPayroll, deletePayroll, listPayroll, payrollPeople } from './services/payroll.ts';
import { itemDetails, itemsSold, listReceipts } from './services/history.ts';
import { checkOwnerCode, counterUserId, setupCounterStore, storeOf } from './services/stores.ts';
import type { StoreId } from '../shared/stores.ts';
import { nextInternalBarcode } from './services/barcodes.ts';
import { applyCount, cancelCount, getCount, listCounts, scanCount, setCounted, startCount } from './services/counts.ts';
import { closeShift, currentShift, listShifts, openShift, recordCashMovement, requireOpenShift, shiftReport } from './services/shifts.ts';
import {
  analyseSale,
  checkCredit,
  completeSale,
  getRefundReceipt,
  createRefund,
  getReceipt,
  holdSale,
  isPastReturnWindow,
  listHeld,
  listQuickButtons,
  resumeHeld,
  saveQuickButton,
  voidSale,
} from './services/sales.ts';
import type { PosProduct, RecentSale } from '../shared/api.ts';
import { randomUUID } from 'node:crypto';
import { scopeKey } from '../shared/sales.ts';
import { buildReceiptHtml, type PrintSettings, type ReceiptDoc } from '../shared/receipt.ts';
import { applyImport, exportItemsCsv, importChanges, previewImport } from './services/importExport.ts';
import { checkRange, salesReport, scaleForPrivacy, stockValueReport, summaryView } from './services/reports.ts';
import { checksReport, reviewFlag } from './services/checks.ts';
import { BackupManager, type BackupHost } from './backup/manager.ts';
import type { RemoteServer } from './remote/server.ts';
import fs from 'node:fs';
import { deleteExpense, listExpenseCategories, listExpenses, saveExpense, saveExpenseCategory } from './services/expenses.ts';
import { buildXlsx, toCsv, type Cell, type Sheet } from './export/xlsx.ts';
import {
  cellValue,
  checksReportPage,
  itemsSoldPage,
  itemsSoldTables,
  checksTables,
  formatRange,
  salesReportPage,
  salesTables,
  stockReportPage,
  stockTables,
  tablesToCsvRows,
  type DocContext,
  type Table,
} from '../shared/reportDoc.ts';
import { addDays, dayOf, rangeBounds } from '../shared/reports.ts';
import { translate, hasKey } from '../renderer/i18n/i18n.ts';
import { findTheme } from '../renderer/theme/themes.ts';
import type { Language } from '../shared/types.ts';

/** Things only the Electron shell can do (file dialogs, disk), injected so the API stays testable. */
export interface Platform {
  version: string;
  readLogoDataUrl(): string | null;
  chooseLogo(): Promise<string | null>;
  removeLogo(): void;
  /** Assaf Sport's first run: puts its logo (black and white, for receipts and labels) in its data folder. */
  installBrandLogo?(): void;
  /** Prints a page. With a printer name it goes straight there at the given page size (mm); without, Windows asks. */
  /** Labels straight to a label printer (TSPL), each label its own HTML page. */
  printLabelsDirect(printer: string, labels: { html: string; copies: number }[], opts: { widthMm: number; heightMm: number; gapMm: number; flip: boolean }): Promise<void>;
  printHtml(html: string, opts?: { printer?: string | null; pageMm?: { w: number; h: number } | null }): Promise<boolean>;
  /** Receipt printer. */
  printers(): Promise<{ name: string; isDefault: boolean }[]>;
  printReceipt(html: string, settings: PrintSettings, opts: { openDrawer: boolean }): Promise<void>;
  openDrawer(settings: PrintSettings): Promise<void>;
  savePdf(html: string, paperWidthMm: number, fileName: string): Promise<string | null>;
  /** A4 report as PDF, through a Save dialog. */
  saveReportPdf(html: string, fileName: string): Promise<string | null>;
  /** Any other file, through a Save dialog. */
  saveFile(data: Uint8Array, fileName: string, filter: { name: string; extensions: string[] }): Promise<string | null>;
  /** Folders for backups and the step that restores one. */
  backupHost: BackupHost;
  /** Folder picker (for the backup drive). */
  chooseFolder(): Promise<string | null>;
  /** File picker for a backup to restore. */
  chooseBackupFile(): Promise<string | null>;
  /** The phone server (absent where there is none, e.g. inside a phone's own session). */
  remote?: RemoteControl;
}

export type RemoteControl = Pick<RemoteServer, 'status' | 'configure' | 'pair' | 'revoke' | 'cancelPairing'>;

const SETTINGS_ACTION: Record<SettingsKey, ActionKey> = {
  store: 'settings.store',
  appearance: 'settings.theme',
  region: 'settings.language',
  security: 'settings.store',
  sales: 'settings.store',
  printer: 'hardware.configure',
  receipt: 'settings.receipt',
};

type Handler<M extends ApiMethod> = (args: ApiArgs<M>) => ApiReturn<M> | Promise<ApiReturn<M>>;

export class Api {
  private session: Session | null = null;
  /** Which shop this database is; decided once, when the Api is made. */
  private readonly store: StoreId;
  /** Approvals given at the till (e.g. for a discount), used when the sale is completed. */
  private approvals = new Map<string, { sessionId: number; approverId: number; actions: Set<ActionKey>; scope: string; expires: number }>();
  private lastActivity = 0;
  readonly auth: Auth;
  readonly backups: BackupManager;
  private readonly device: 'till' | 'remote';
  private readonly db: Db;
  private readonly platform: Platform;
  private readonly now: () => number;
  private readonly handlers: { [M in ApiMethod]: Handler<M> };

  constructor(db: Db, platform: Platform, opts: { now?: () => number; device?: 'till' | 'remote' } = {}) {
    this.db = db;
    this.platform = platform;
    this.now = opts.now ?? Date.now;
    this.device = opts.device ?? 'till';
    this.auth = new Auth(db, { now: this.now, device: this.device });
    this.store = storeOf(db);
    this.backups = new BackupManager(db, platform.backupHost, this.now);

    const db_ = db;
    this.handlers = {
      'app.status': () => {
        // Polled by the till; locks it when idle without counting the poll as activity.
        this.expireIfIdle();
        return this.status();
      },
      'setup.run': (a) => {
        if (this.store !== 'hosam') throw new AppError('denied', 'Use this shop’s own setup.');
        runSetup(db_, a);
        return this.status();
      },
      'setup.counter': (a) => {
        if (this.store !== 'assaf' || this.device !== 'till') throw new AppError('denied', 'You don’t have access to this.');
        setupCounterStore(db_, { ...a, ownerCode: checkOwnerCode(a.ownerCode) });
        this.platform.installBrandLogo?.();
        this.session = this.auth.loginCounter(counterUserId(db_));
        this.lastActivity = this.now();
        return this.status();
      },
      'auth.counterLogin': () => {
        // Only Assaf Sport's till opens without a sign-in; never a phone, never Hosam Fashion.
        if (this.store !== 'assaf' || this.device !== 'till') throw new AppError('denied', 'You don’t have access to this.');
        if (isSetupNeeded(db_)) throw new AppError('conflict', 'Finish setting up the store first.');
        if (this.session) this.auth.logout(this.session);
        this.session = this.auth.loginCounter(counterUserId(db_));
        this.lastActivity = this.now();
        return this.status();
      },
      'auth.login': (a) => {
        if (isSetupNeeded(db_)) throw new AppError('conflict', 'Finish setting up the store first.');
        if (this.session) this.auth.logout(this.session);
        this.session = this.auth.login(String(a.username ?? ''), String(a.code ?? ''));
        this.lastActivity = this.now();
        return this.status();
      },
      'auth.usernameFor': (a) => {
        if (isSetupNeeded(db_)) throw new AppError('conflict', 'Finish setting up the store first.');
        return { username: this.auth.usernameFor(String(a.code ?? '')) };
      },
      'auth.phoneLogin': (a) => {
        // Phones sign in with a separate phone PIN, never a till code (see remote/server.ts).
        if (this.device !== 'remote') throw new AppError('denied', 'Phones only.');
        if (this.session) this.auth.logout(this.session);
        this.session = this.auth.loginPhone(Number(a.userId), String(a.pin ?? ''));
        this.lastActivity = this.now();
        return this.status();
      },
      'phone.people': () => {
        if (this.device !== 'remote') throw new AppError('denied', 'Phones only.');
        return this.auth.phonePeople();
      },
      'auth.logout': () => {
        this.signOut();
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
        // Currency, digits and week start are the shop's settings, not just the language.
        if (key === 'region' && this.store === 'assaf') this.guard('settings.store', a.approvalCode);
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

      'summary.status': (a) => {
        this.guard('special_codes.manage', a.approvalCode);
        return summaryStatus(db_);
      },
      'summary.save': (a) => {
        const actor = this.guard('special_codes.manage', a.approvalCode);
        saveSummaryAccount(db_, actor, { username: a.username, password: a.password ?? null, enabled: a.enabled });
        return summaryStatus(db_);
      },
      'summary.view': (a) => {
        const s = this.requireSession();
        if (s.mode !== 'privacy') throw new AppError('denied', 'You don’t have access to this.');
        return summaryView(db_, checkRange(a.range), privacyPct(db_), getSettings(db_).sales.taxRateBp);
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
        this.stockAccess();
        const canSeeCost = this.canSeeCost();
        return { ...listStock(db_, a, canSeeCost), canSeeCost };
      },
      'inv.product': (a) => {
        this.guard('inventory.view');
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
          // Switching a size/colour off is removing it.
          const archived = (a.product?.variants ?? []).some((v) => {
            if (!v?.id || v.isActive !== false) return false;
            return db_.get<{ is_active: number }>('SELECT is_active FROM product_variants WHERE id = ?', v.id)?.is_active === 1;
          });
          if (archived) actor = { ...actor, ...this.approverOf('product.delete', a.approvalCode) };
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
        this.guard('inventory.view');
        return listMovements(db_, Number(a.variantId));
      },
      'storage.add': (a) => {
        const actor = this.guard('storage.manage', a.approvalCode);
        addToStorage(db_, actor, a.lines, { useCurrentCost: !this.canSeeCost(), note: a.note });
        return { ok: true as const };
      },
      'storage.bringIn': (a) => {
        const actor = this.guard('storage.manage', a.approvalCode);
        bringIntoStore(db_, actor, a.lines, a.note);
        return { ok: true as const };
      },
      'storage.setQty': (a) => {
        const actor = this.guard('storage.manage', a.approvalCode);
        return { qtyOutside: setStorageQty(db_, actor, Number(a.variantId), Math.trunc(Number(a.qty)), String(a.note ?? '')) };
      },

      'payroll.people': () => {
        this.guard('payroll.manage');
        return payrollPeople(db_);
      },
      'payroll.list': (a) => {
        this.guard('payroll.manage');
        return listPayroll(db_, a.period ?? null);
      },
      'payroll.add': (a) => {
        const actor = this.guard('payroll.manage');
        let full = actor;
        // Cash taken from the till is a pay-out from the drawer, like any expense paid from the till.
        if (a.entry?.method === 'till') full = { ...actor, ...this.approverOfMerged(actor, 'cash.pay_out', a.approvalCode) };
        return addPayroll(db_, full, a.entry, dayOf(new Date(this.now())));
      },
      'payroll.delete': (a) => {
        const actor = this.guard('payroll.manage');
        deletePayroll(db_, actor, Number(a.id), String(a.reason ?? ''));
        return { ok: true as const };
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

      // ---------- Selling ----------
      'shift.current': () => {
        const s = this.requireSession();
        const shift = currentShift(db_);
        // Privacy view may know a shift is open, never the cash in it.
        return { shift: shift && s.mode === 'privacy' ? { ...shift, openingCashFils: 0 } : shift };
      },
      'shift.open': (a) => {
        const actor = this.guard('shift.open', a.approvalCode);
        return { shift: openShift(db_, actor, a.openingCashFils) };
      },
      'shift.cash': async (a) => {
        const action: ActionKey =
          a.kind === 'pay_in' ? 'cash.pay_in' : a.kind === 'pay_out' ? 'cash.pay_out' : a.kind === 'cash_back' ? 'cash.back' : 'cash.open_drawer_no_sale';
        const actor = this.guard(action, a.approvalCode);
        recordCashMovement(db_, actor, a.kind, Number(a.amountFils) || 0, a.reason);
        // Cash going in or out of the drawer opens it, when a printer with a drawer is set up.
        const ps = this.printSettings();
        if (ps.transport !== 'none' || ps.drawerPort) await this.platform.openDrawer(ps).catch(() => undefined);
        return { ok: true as const };
      },
      'shift.report': (a) => {
        this.guard('shift.x_report', a.approvalCode);
        return shiftReport(db_, a.shiftId ? Number(a.shiftId) : requireOpenShift(db_).id);
      },
      'shift.close': (a) => {
        const actor = this.guard('shift.close_z', a.approvalCode);
        const report = closeShift(db_, actor, a.countedCashFils, a.note);
        // The end of the day is the moment worth keeping: back up (to the drive too, if it's plugged in).
        this.autoBackup('shift_close');
        return report;
      },
      'shift.list': (a) => {
        this.guard('shift.x_report', a.approvalCode);
        // Past shifts are a report: at Assaf Sport's counter they need the owner PIN.
        if (this.store === 'assaf') this.guard('report.view_sales_totals', a.approvalCode);
        return listShifts(db_);
      },
      'pos.products': (a) => {
        this.sellAccess();
        return posProducts(db_, a.categoryId ?? null, String(a.search ?? ''));
      },
      'pos.quickButtons': () => {
        this.sellAccess();
        return listQuickButtons(db_);
      },
      'sale.authorize': (a) => {
        const s = this.requireSession();
        const actions = (a.actions ?? []).filter(isActionKey);
        let approverId: number | null = null;
        for (const action of actions) {
          const actor = guard(db_, this.auth, s, action, a.approvalCode);
          if (actor.approverId) approverId = actor.approverId;
        }
        audit(db_, { userId: s.userId, approverId, mode: s.mode }, { action: 'sale.authorize', after: { actions, detail: String(a.detail ?? '').slice(0, 200) } });
        if (!approverId) return { token: null };
        const token = randomUUID();
        this.approvals.set(token, { sessionId: s.id, approverId, actions: new Set(actions), scope: scopeKey(a.scope), expires: this.now() + 15 * 60_000 });
        return { token };
      },
      'sale.complete': (a) => {
        const s = this.requireSession();
        const settings = getSettings(db_).sales;
        const { needs, scoped } = analyseSale(db_, a.sale, settings);
        const live = (a.tokens ?? [])
          .map((t) => this.approvals.get(t))
          .filter((t): t is NonNullable<typeof t> => Boolean(t && t.sessionId === s.id && t.expires > this.now()));
        let approverId: number | null = null;
        const check = (action: ActionKey, scope: string) => {
          const level = sessionLevel(db_, s, action);
          if (level === 'allowed') return;
          if (level === 'denied') throw new AppError('denied', 'You don’t have access to this.', { action });
          // An approval only counts for exactly what it was given for.
          const covered = live.find((t) => t.actions.has(action) && t.scope === scope);
          if (covered) {
            approverId = covered.approverId;
            return;
          }
          approverId = guard(db_, this.auth, s, action, a.approvalCode).approverId ?? approverId;
        };
        for (const x of scoped) check(x.action, x.scope);
        for (const action of needs) if (!scoped.some((x) => x.action === action)) check(action, '');
        const saleId = completeSale(db_, { userId: s.userId, mode: s.mode, approverId }, a.sale, settings);
        for (const t of a.tokens ?? []) this.approvals.delete(t);
        return getReceipt(db_, { saleId }, settings.returnDays, this.now());
      },
      'sale.find': (a) => {
        this.anyOf(['refund.create', 'exchange.create', 'sale.void_sale', 'sale.reprint_receipt']);
        return getReceipt(db_, { receiptNo: Math.trunc(Number(a.receiptNo)) }, getSettings(db_).sales.returnDays, this.now());
      },
      'sale.recent': () => {
        this.anyOf(['sale.void_sale', 'sale.reprint_receipt']);
        const shift = currentShift(db_);
        if (!shift) return [];
        return db_
          .all<{ id: number; receipt_no: number; created_at: string; total_fils: number; status: 'completed' | 'voided'; name: string; items_count: number }>(
            'SELECT s.id, s.receipt_no, s.created_at, s.total_fils, s.status, u.name, s.items_count FROM sales s JOIN users u ON u.id = s.cashier_id WHERE s.shift_id = ? ORDER BY s.id DESC LIMIT 30',
            shift.id,
          )
          .map((r): RecentSale => ({ id: r.id, receiptNo: r.receipt_no, createdAt: r.created_at, totalFils: r.total_fils, status: r.status, cashierName: r.name, itemsCount: r.items_count }));
      },
      'sale.void': (a) => {
        const actor = this.guard('sale.void_sale', a.approvalCode);
        voidSale(db_, actor, Number(a.saleId));
        return getReceipt(db_, { saleId: Number(a.saleId) }, getSettings(db_).sales.returnDays, this.now());
      },
      'refund.create': (a) => {
        const settings = getSettings(db_).sales;
        let actor = this.guard(a.exchange ? 'exchange.create' : 'refund.create', a.approvalCode);
        if (isPastReturnWindow(db_, Number(a.saleId), settings.returnDays, this.now())) {
          actor = { ...actor, ...this.approverOf('refund.after_window', a.approvalCode) };
        }
        return createRefund(db_, actor, { saleId: Number(a.saleId), items: a.items, method: a.exchange ? 'credit' : a.method, reason: a.reason }, settings);
      },
      'credit.check': (a) => {
        this.sellAccess();
        return checkCredit(db_, String(a.code ?? ''));
      },
      'rep.identify': (a) => {
        this.sellAccess();
        return this.auth.identify(String(a.code ?? ''));
      },
      'held.list': () => {
        this.sellAccess();
        return listHeld(db_);
      },
      'held.hold': (a) => {
        const actor = this.guard('sale.hold', a.approvalCode);
        holdSale(db_, actor, a.label, a.cart);
        return listHeld(db_);
      },
      'held.resume': (a) => {
        this.guard('sale.hold', a.approvalCode);
        return { cart: resumeHeld(db_, Number(a.id)) };
      },
      'qb.list': () => {
        this.requireSession();
        return listQuickButtons(db_, true);
      },
      'qb.save': (a) => {
        const actor = this.guard('settings.quick_buttons', a.approvalCode);
        saveQuickButton(db_, actor, a);
        return listQuickButtons(db_, true);
      },

      // ---------- Printing ----------
      'print.printers': () => {
        this.anyOf(['hardware.configure', 'hardware.test_print']);
        return this.platform.printers();
      },
      'print.testDrawer': async (a) => {
        this.guard('hardware.test_print', a.approvalCode);
        await this.platform.openDrawer(this.printSettings());
        return { ok: true as const };
      },
      'print.test': async (a) => {
        this.guard('hardware.test_print', a.approvalCode);
        await this.print({ kind: 'test' }, false);
        return { ok: true as const };
      },
      'print.sale': async (a) => {
        const saleId = Number(a.saleId);
        const first = this.isFirstPrint(saleId);
        if (!first) {
          const actor = this.guard('sale.reprint_receipt', a.approvalCode);
          // Each copy is logged with its time, so Checks can show when receipts were printed again.
          audit(db_, actor, { action: 'sale.reprint', entity: 'sale', entityId: saleId, after: { pdf: false } });
        }
        const settings = getSettings(db_);
        const sale = db_.get<{ status: string; has_cash: number }>(
          `SELECT status, EXISTS (SELECT 1 FROM payments p WHERE p.sale_id = sales.id AND p.method = 'cash') AS has_cash FROM sales WHERE id = ?`,
          saleId,
        )!;
        // The drawer opens once, when the sale is finished: on every sale or only when cash was paid (Settings > Printer).
        const mode = settings.printer.drawerMode;
        const drawer = first && sale.status === 'completed' && (mode === 'every' || (mode === 'cash' && sale.has_cash === 1));
        db_.run('UPDATE sales SET print_count = print_count + 1 WHERE id = ?', saleId);
        if (!a.receipt) {
          if (drawer) await this.platform.openDrawer(this.printSettings());
          return { printed: false, drawer };
        }
        const receipt = getReceipt(db_, { saleId }, settings.sales.returnDays, this.now());
        await this.print({ kind: 'sale', receipt, copy: !first }, drawer);
        return { printed: true, drawer };
      },
      'print.salePdf': async (a) => {
        const saleId = Number(a.saleId);
        const first = this.isFirstPrint(saleId, true);
        if (!first) {
          const actor = this.guard('sale.reprint_receipt', a.approvalCode);
          audit(db_, actor, { action: 'sale.reprint', entity: 'sale', entityId: saleId, after: { pdf: true } });
        }
        const receipt = getReceipt(db_, { saleId }, getSettings(db_).sales.returnDays, this.now());
        const html = this.receiptHtml({ kind: 'sale', receipt, copy: !first });
        return { path: await this.platform.savePdf(html, this.printSettings().paperWidthMm, `receipt-${receipt.receiptNo}.pdf`) };
      },
      'print.refund': async (a) => {
        this.anyOf(['refund.create', 'exchange.create']);
        await this.print({ kind: 'refund', refund: getRefundReceipt(db_, Number(a.refundNo)) }, false);
        return { ok: true as const };
      },
      'print.shift': async (a) => {
        this.guard('shift.x_report', a.approvalCode);
        const report = shiftReport(db_, Number(a.shiftId));
        await this.print({ kind: 'shift', report, final: report.closedAt !== null }, false);
        return { ok: true as const };
      },

      'labels.print': async (a) => {
        this.guard('barcode.print_labels', a.approvalCode);
        const html = String(a.html ?? '');
        if (html.length > 5_000_000) throw invalid('Too many labels at once.');
        const printer = typeof a.printer === 'string' && a.printer.trim() ? a.printer.trim().slice(0, 200) : null;
        let pageMm: { w: number; h: number } | null = null;
        if (a.pageMm) {
          const w = Number(a.pageMm.w);
          const h = Number(a.pageMm.h);
          if (!(w >= 15 && w <= 120 && h >= 15 && h <= 120)) throw invalid('Label size must be 15 to 120 mm.');
          pageMm = { w, h };
        }
        if (printer && !(await this.platform.printers()).some((p) => p.name === printer)) {
          throw new AppError('conflict', 'That label printer isn’t connected. Check it is on and plugged in, or choose it again.');
        }
        const printed = await this.platform.printHtml(html, { printer, pageMm });
        if (!printed && printer) throw new AppError('conflict', 'The label printer didn’t accept the job. Check it is on, has labels, and isn’t paused in Windows.');
        return { printed };
      },
      'labels.printDirect': async (a) => {
        this.guard('barcode.print_labels', a.approvalCode);
        const printer = String(a.printer ?? '').trim().slice(0, 200);
        if (!printer) throw invalid('Choose the label printer.');
        const widthMm = Number(a.widthMm);
        const heightMm = Number(a.heightMm);
        const gapMm = Number(a.gapMm ?? 2);
        if (!(widthMm >= 15 && widthMm <= 120 && heightMm >= 15 && heightMm <= 120)) throw invalid('Label size must be 15 to 120 mm.');
        if (!(gapMm >= 0 && gapMm <= 10)) throw invalid('The gap between labels must be 0 to 10 mm.');
        const labels = (Array.isArray(a.labels) ? a.labels : []).map((l) => ({ html: String(l?.html ?? ''), copies: Math.trunc(Number(l?.copies)) }));
        if (labels.length === 0 || labels.length > 500) throw invalid('Print between 1 and 500 different labels at a time.');
        if (labels.some((l) => !(l.copies >= 1 && l.copies <= 999) || l.html.length > 200_000)) throw invalid('Each label can be printed 1 to 999 times.');
        if (!(await this.platform.printers()).some((p) => p.name === printer)) {
          throw new AppError('conflict', 'That label printer isn’t connected. Check it is on and plugged in, or choose it again.');
        }
        try {
          await this.platform.printLabelsDirect(printer, labels, { widthMm, heightMm, gapMm, flip: Boolean(a.flip) });
        } catch (e) {
          throw new AppError('conflict', `The label printer didn’t accept the job: ${e instanceof Error ? e.message : String(e)}`);
        }
        return { printed: true };
      },
      'labels.printers': () => {
        this.guard('barcode.print_labels');
        return this.platform.printers();
      },
      'report.access': () => {
        const s = this.requireSession();
        return {
          sales: sessionLevel(db_, s, 'report.view_sales_totals'),
          profit: sessionLevel(db_, s, 'report.view_profit'),
          byRep: sessionLevel(db_, s, 'report.view_by_rep'),
          stock: sessionLevel(db_, s, 'report.view_inventory_value'),
          export: sessionLevel(db_, s, 'report.export'),
          checks: hidesFigures(s) ? 'denied' : sessionLevel(db_, s, 'report.view_discrepancies'),
          items: sessionLevel(db_, s, 'inventory.view'),
        };
      },
      'report.sales': (a) => this.buildSalesReport(a.range, a.approvalCode),
      'history.receipts': (a) => {
        const own = this.receiptScope(a.approvalCode, Boolean(a.all));
        return listReceipts(db_, { range: checkRange(a.range), search: a.search, userId: own === null ? a.userId ?? null : null, method: a.method ?? null }, own);
      },
      'history.receipt': (a) => {
        const own = this.receiptScope(a.approvalCode);
        const sale = db_.get<{ id: number; cashier_id: number; rep_id: number }>('SELECT id, cashier_id, rep_id FROM sales WHERE id = ?', Number(a.saleId));
        if (!sale || (own !== null && sale.cashier_id !== own && sale.rep_id !== own)) throw new AppError('not_found', 'Receipt not found.');
        const receipt = getReceipt(db_, { saleId: sale.id }, getSettings(db_).sales.returnDays, this.now());
        const refunds = db_.all<{ refund_no: number; created_at: string; total_fils: number; method: string; user: string }>(
          'SELECT f.refund_no, f.created_at, f.total_fils, f.method, u.name AS user FROM refunds f JOIN users u ON u.id = f.user_id WHERE f.sale_id = ? ORDER BY f.id',
          sale.id,
        );
        return { receipt, refunds: refunds.map((r) => ({ refundNo: r.refund_no, createdAt: r.created_at, totalFils: r.total_fils, method: r.method, userName: r.user })) };
      },
      'history.itemsSold': (a) => this.buildItemsSold(a.range, Boolean(a.grouped), a.approvalCode),
      'inv.itemDetails': (a) => {
        this.guard('inventory.view');
        // Its sales figures are a report: at Assaf Sport's counter they need the owner PIN.
        if (this.store === 'assaf') this.guard('report.view_sales_totals', a.approvalCode);
        return itemDetails(db_, Number(a.productId), this.canSeeCost(), this.now());
      },
      'backup.status': () => {
        this.anyOf(['backup.run', 'backup.configure', 'backup.restore']);
        return this.backups.status();
      },
      'backup.run': (a) => {
        const actor = this.guard('backup.run', a.approvalCode);
        return this.backups.run('manual', actor);
      },
      'backup.chooseFolder': async (a) => {
        const actor = this.guard('backup.configure', a.approvalCode);
        const dir = await this.platform.chooseFolder();
        return dir ? this.backups.configure(actor, { externalDir: dir }) : this.backups.status();
      },
      'backup.configure': (a) => {
        const actor = this.guard('backup.configure', a.approvalCode);
        // The screen can clear the drive folder but never type a path; folders come from the picker.
        if (a.externalDir !== undefined && a.externalDir !== null) throw invalid('Choose the folder with the button.');
        return this.backups.configure(actor, { externalDir: a.externalDir, keepLocal: a.keepLocal, keepExternal: a.keepExternal });
      },
      'backup.setPassword': (a) => {
        const actor = this.guard('backup.configure', a.approvalCode);
        return this.backups.setPassword(actor, a.password === null ? null : String(a.password ?? ''));
      },
      'backup.pickFile': async (a) => {
        this.guard('backup.restore', a.approvalCode);
        const file = await this.platform.chooseBackupFile();
        if (!file) return null;
        try {
          return this.backups.pick(file);
        } catch {
          throw invalid('That file isn’t a backup made by this app.');
        }
      },
      'backup.check': (a) => {
        this.guard('backup.restore', a.approvalCode);
        const { info, dbFile } = this.backups.check(a.source, a.password ?? null);
        fs.rmSync(dbFile, { force: true });
        return info;
      },
      'backup.restore': async (a) => {
        const actor = this.guard('backup.restore', a.approvalCode);
        return this.backups.restore(actor, a.source, a.password ?? null);
      },
      'remote.status': (a) => {
        this.guard('remote.configure', a?.approvalCode ?? null);
        return this.remote().status();
      },
      'remote.cancelPair': (a) => {
        this.guard('remote.configure', a.approvalCode);
        this.remote().cancelPairing();
        return { ok: true as const };
      },
      'remote.myPin': () => {
        const s = this.requireSession();
        // Under duress this looks exactly as usual; only saving is quietly refused, like other blocked actions.
        return { allowed: s.mode !== 'privacy' && sessionLevel(db_, s, 'remote.view') === 'allowed', hasPin: this.auth.hasPhonePin(s.userId) };
      },
      'remote.setMyPin': (a) => {
        const s = this.requireSession();
        if (this.device !== 'till' || s.mode !== 'normal' || sessionLevel(db_, s, 'remote.view') !== 'allowed') {
          throw new AppError('denied', 'You don’t have access to this.', { action: 'remote.view' });
        }
        this.auth.setPhonePin(s, a.pin === null ? null : String(a.pin ?? ''));
        return { allowed: true, hasPin: a.pin !== null };
      },
      'remote.configure': async (a) => {
        const actor = this.guard('remote.configure', a.approvalCode);
        return this.remote().configure(actor, { enabled: a.enabled, port: a.port });
      },
      'remote.pair': (a) => {
        const actor = this.guard('remote.configure', a.approvalCode);
        return this.remote().pair(actor, typeof a.address === 'string' ? a.address : null);
      },
      'remote.revoke': (a) => {
        const actor = this.guard('remote.configure', a.approvalCode);
        return this.remote().revoke(actor, Number(a.id));
      },
      'phone.today': () => {
        const s = this.requireSession();
        if (sessionLevel(db_, s, 'remote.view') !== 'allowed') throw new AppError('denied', 'You don’t have access to this.', { action: 'remote.view' });
        const today = dayOf(new Date(this.now()));
        const report = this.buildSalesReport({ from: today, to: today }, null);
        const scale = (f: number) => (report.scaled ? Math.round((f * privacyPct(db_)) / 100) : f);
        // Yesterday up to the same time, for "how are we doing".
        const nowMs = this.now();
        const yStart = rangeBounds({ from: addDays(today, -1), to: addDays(today, -1) }).startIso;
        const yNow = new Date(nowMs - 86_400_000).toISOString();
        const ySales = db_.get<{ v: number | null }>("SELECT SUM(total_fils) AS v FROM sales WHERE status = 'completed' AND created_at >= ? AND created_at < ?", yStart, yNow)!.v ?? 0;
        const yRefunds = db_.get<{ v: number | null }>('SELECT SUM(total_fils) AS v FROM refunds WHERE created_at >= ? AND created_at < ?', yStart, yNow)!.v ?? 0;
        const shift = currentShift(db_);
        const canCash = !hidesFigures(s) && sessionLevel(db_, s, 'shift.x_report') === 'allowed';
        const recent = hidesFigures(s)
          ? []
          : db_
              .all<{ receipt_no: number; created_at: string; total_fils: number; items_count: number; rep: string; status: 'completed' | 'voided' }>(
                `SELECT s.receipt_no, s.created_at, s.total_fils, s.items_count, u.name AS rep, s.status
                   FROM sales s JOIN users u ON u.id = s.rep_id WHERE s.created_at >= ? ORDER BY s.id DESC LIMIT 15`,
                rangeBounds({ from: today, to: today }).startIso,
              )
              .map((r) => ({ receiptNo: r.receipt_no, at: r.created_at, totalFils: r.total_fils, items: r.items_count, rep: r.rep, status: r.status }));
        return {
          scaled: report.scaled,
          netFils: report.summary.netFils,
          salesCount: report.summary.salesCount,
          itemsSold: report.summary.itemsSold,
          avgSaleFils: report.summary.avgSaleFils,
          refundsFils: report.summary.refundsFils,
          yesterdaySoFarFils: scale(ySales - yRefunds),
          byMethod: report.byMethod.map((m) => ({ method: m.method, amountFils: m.salesFils - m.refundsFils })),
          shift: {
            open: shift !== null,
            openedAt: shift?.openedAt ?? null,
            openedBy: shift?.openedBy ?? null,
            expectedCashFils: shift && canCash ? shiftReport(db_, shift.id).expectedCashFils : null,
          },
          recent,
        };
      },
      'checks.report': (a) => this.buildChecksReport(a.range, a.approvalCode),
      'checks.review': (a) => {
        const actor = this.guard('report.view_discrepancies', a.approvalCode);
        // Only something the session can see flagged, unchecked, in the period it is looking at can be marked.
        // (Under duress the alarms are not in that report, so they can't be marked as seen from there.)
        const report = this.buildChecksReport(a.range, a.approvalCode);
        reviewFlag(db_, actor, report, String(a.kind), Number(a.refId), String(a.note ?? ''));
        return { ok: true as const };
      },
      'report.stock': (a) => this.buildStockReport(a.approvalCode),
      'report.export': async (a) => {
        const actor = this.guard('report.export', a.approvalCode);
        const language: Language = a.language === 'ar' ? 'ar' : 'en';
        const settings = getSettings(db_);
        const ctx = this.docContext(language);
        // Paper is white: a dark theme's light accent would wash out, so those print in denim.
        const theme = findTheme(settings.appearance.themeId);
        const accent = settings.appearance.accent ?? (theme.dark ? '#23408E' : theme.tokens['--accent'] ?? '#23408E');
        let title: string, period: string, tables: Table[], html: string, base: string;
        if (a.kind === 'checks') {
          const rep = this.buildChecksReport(a.range, a.approvalCode);
          title = ctx.t('chk.title');
          period = formatRange(rep.range, ctx);
          tables = checksTables(rep, ctx);
          html = checksReportPage(rep, ctx, accent);
          base = rep.range.from === rep.range.to ? `checks-${rep.range.from}` : `checks-${rep.range.from}-to-${rep.range.to}`;
        } else if (a.kind === 'items') {
          const full = this.buildItemsSold(a.range, Boolean(a.grouped), a.approvalCode);
          // The same rows as on screen: search and category filter applied.
          const q = String(a.search ?? '').trim().toLowerCase();
          const rows = full.rows.filter(
            (r) => (!a.categoryId || r.categoryId === a.categoryId) && (!q || `${r.nameEn} ${r.nameAr} ${r.barcode}`.toLowerCase().includes(q)),
          );
          const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((x, r) => x + f(r), 0);
          const rep = {
            ...full,
            rows,
            totals: {
              soldQty: sum((r) => r.soldQty), returnedQty: sum((r) => r.returnedQty), netQty: sum((r) => r.netQty), salesFils: sum((r) => r.salesFils),
              costFils: full.totals.costFils === null ? null : sum((r) => r.costFils ?? 0),
              profitFils: full.totals.profitFils === null ? null : sum((r) => r.profitFils ?? 0),
            },
          };
          title = ctx.t('hs.itemsTitle');
          period = formatRange(rep.range, ctx);
          tables = itemsSoldTables(rep, ctx);
          html = itemsSoldPage(rep, ctx, accent);
          base = rep.range.from === rep.range.to ? `items-sold-${rep.range.from}` : `items-sold-${rep.range.from}-to-${rep.range.to}`;
        } else if (a.kind === 'stock') {
          const rep = this.buildStockReport(a.approvalCode);
          title = ctx.t('rpt.stockValue');
          period = ctx.printedAt;
          tables = stockTables(rep, ctx);
          html = stockReportPage(rep, ctx, accent);
          base = `stock-value-${dayOf(new Date(this.now()))}`;
        } else {
          const rep = this.buildSalesReport(a.range, a.approvalCode);
          title = ctx.t('rpt.title');
          period = formatRange(rep.range, ctx);
          tables = salesTables(rep, ctx);
          html = salesReportPage(rep, ctx, accent);
          base = rep.range.from === rep.range.to ? `sales-${rep.range.from}` : `sales-${rep.range.from}-to-${rep.range.to}`;
        }
        let path: string | null;
        if (a.format === 'pdf') {
          path = await this.platform.saveReportPdf(html, `${base}.pdf`);
        } else if (a.format === 'xlsx') {
          const bytes = buildXlsx(tablesToSheets(title, period, tables), { rtl: language === 'ar', moneyDecimals: settings.region.currency.decimals });
          path = await this.platform.saveFile(bytes, `${base}.xlsx`, { name: 'Excel', extensions: ['xlsx'] });
        } else if (a.format === 'csv') {
          const csv = toCsv(tablesToCsvRows(title, period, tables));
          path = await this.platform.saveFile(new TextEncoder().encode(csv), `${base}.csv`, { name: 'CSV', extensions: ['csv'] });
        } else {
          throw invalid('Unknown file type.');
        }
        if (path) audit(db_, actor, { action: 'report.export', entity: 'report', after: { kind: a.kind, format: a.format, range: a.range ?? null } });
        return { path };
      },
      'expense.categories': () => {
        this.expenseAccess();
        return listExpenseCategories(db_);
      },
      'expense.saveCategory': (a) => {
        const actor = this.guard('expense.manage_categories', a.approvalCode);
        saveExpenseCategory(db_, actor, a);
        return listExpenseCategories(db_);
      },
      'expense.list': (a) => {
        const s = this.expenseViewAccess();
        const rows = listExpenses(db_, a.from, a.to);
        const out = { rows, totalFils: rows.reduce((t, e) => t + e.amountFils, 0), shiftOpen: currentShift(db_) !== null };
        if (!hidesFigures(s)) return out;
        // Privacy view: amounts leave this process already scaled, like the reports.
        const pct = privacyPct(db_);
        const scale = (f: number) => Math.round((f * pct) / 100);
        return { ...out, rows: rows.map((e) => ({ ...e, amountFils: scale(e.amountFils) })), totalFils: scale(out.totalFils) };
      },
      'expense.save': (a) => {
        const e = a.expense;
        let actor = this.guard(e?.id ? 'expense.edit' : 'expense.create', a.approvalCode);
        // Cash from the till is a pay-out from the drawer too.
        if (!e?.id && e?.method === 'till') actor = { ...actor, ...this.approverOfMerged(actor, 'cash.pay_out', a.approvalCode) };
        return saveExpense(db_, actor, e, dayOf(new Date(this.now())));
      },
      'expense.delete': (a) => {
        const actor = this.guard('expense.delete', a.approvalCode);
        deleteExpense(db_, actor, Number(a.id), String(a.reason ?? ''));
        return { ok: true as const };
      },
    };
  }

  /**
   * Whose receipts someone may see: null = everyone's. Without the permission (or its approval)
   * a person sees the receipts they rang up or were credited with.
   */
  private receiptScope(approvalCode?: string | null, wantAll = false): number | null {
    const s = this.requireSession();
    const level = sessionLevel(this.db, s, 'sales.view_receipts');
    if (level === 'allowed') return null;
    const counter = s.roleKey === 'counter';
    if (level === 'approval' && this.receiptsApprovedFor === s.id && (!counter || this.now() < this.receiptsApprovedUntil)) return null;
    // At Assaf Sport's counter every sale is the counter's, so "your own receipts" would be all of them.
    if (level === 'approval' && (approvalCode || wantAll || counter)) {
      // Asks for a manager's (or the owner's) username and PIN; once given, it holds until sign-out, or 15 minutes at the counter.
      this.guard('sales.view_receipts', approvalCode);
      this.receiptsApprovedFor = s.id;
      this.receiptsApprovedUntil = this.now() + 15 * 60_000;
      return null;
    }
    if (counter) throw new AppError('denied', 'You don’t have access to this.');
    return s.userId;
  }

  /** The session a manager approved to see everyone's receipts. */
  private receiptsApprovedFor: number | null = null;
  private receiptsApprovedUntil = 0;

  private buildItemsSold(range: unknown, grouped: boolean, approvalCode?: string | null) {
    const s = this.requireSession();
    this.guard('report.view_sales_totals', approvalCode);
    return itemsSold(this.db, checkRange(range), { grouped, profit: sessionLevel(this.db, s, 'report.view_profit') === 'allowed' });
  }

  private buildSalesReport(range: unknown, approvalCode?: string | null) {
    const s = this.requireSession();
    this.guard('report.view_sales_totals', approvalCode);
    const r = checkRange(range);
    const access = {
      profit: sessionLevel(this.db, s, 'report.view_profit') === 'allowed',
      byRep: sessionLevel(this.db, s, 'report.view_by_rep') === 'allowed',
    };
    const report = salesReport(this.db, r, access, getSettings(this.db).sales.taxRateBp);
    return hidesFigures(s) ? scaleForPrivacy(report, privacyPct(this.db)) : report;
  }

  private remote(): RemoteControl {
    if (!this.platform.remote) throw new AppError('conflict', 'Phone access isn’t available here.');
    return this.platform.remote;
  }

  /** Automatic backups (start, hourly, shift close, quit). Never lets a backup problem stop the till. */
  autoBackup(reason: 'auto' | 'shift_close' | 'quit' = 'auto'): boolean {
    try {
      return this.backups.autoIfDue(reason);
    } catch (err) {
      console.error('Automatic backup failed:', err);
      return false;
    }
  }

  private buildChecksReport(range: unknown, approvalCode?: string | null) {
    const s = this.requireSession();
    this.guard('report.view_discrepancies', approvalCode);
    // The privacy view shows scaled sales; real cash counts and amounts here would give them away.
    if (hidesFigures(s)) throw new AppError('denied', 'You don’t have access to this.', { action: 'report.view_discrepancies' });
    const settings = getSettings(this.db).sales;
    return checksReport(this.db, range as never, {
      returnDays: settings.returnDays,
      maxDiscountPct: settings.maxDiscountPct,
      toleranceFils: settings.cashToleranceFils,
      hideAlarms: s.mode === 'duress',
    });
  }

  private buildStockReport(approvalCode?: string | null) {
    const s = this.requireSession();
    this.guard('report.view_inventory_value', approvalCode);
    const report = stockValueReport(this.db);
    return hidesFigures(s) ? scaleForPrivacy(report, privacyPct(this.db)) : report;
  }

  /** The list of expense types: anyone who may record an expense (even with approval) or see profit. */
  private expenseAccess(): Session {
    return this.anyOf(['expense.create', 'expense.edit', 'expense.delete', 'expense.manage_categories', 'report.view_profit']);
  }

  /** The expenses themselves (salaries, rent…): only people fully allowed to manage them or see profit. */
  private expenseViewAccess(): Session {
    const s = this.requireSession();
    const keys: ActionKey[] = ['expense.edit', 'expense.delete', 'report.view_profit'];
    if (!keys.some((k) => sessionLevel(this.db, s, k) === 'allowed')) {
      throw new AppError('denied', 'You don’t have access to this.', { action: 'report.view_profit' });
    }
    return s;
  }

  /** A second permission in one request; keeps the first approver if this one needs none. */
  private approverOfMerged(actor: { approverId?: number | null }, action: ActionKey, approvalCode?: string | null): { approverId?: number | null } {
    const extra = this.approverOf(action, approvalCode);
    return extra.approverId ? extra : actor.approverId ? { approverId: actor.approverId } : {};
  }

  private docContext(language: Language): DocContext {
    const settings = getSettings(this.db);
    const digits = settings.region.digits;
    const t = (key: string, vars?: Record<string, string | number>) => (hasKey(key) ? translate(language, key, vars ?? {}, digits) : key);
    const printedAt = new Intl.DateTimeFormat(language === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(this.now()));
    return {
      t,
      language,
      digits,
      currency: settings.region.currency,
      storeName: language === 'ar' ? settings.store.nameAr || settings.store.name : settings.store.name || settings.store.nameAr,
      printedAt: t('rpt.printedAt', { date: printedAt }),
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
    // Someone switched off, moved to another role, or a special code turned off: that sign-in ends now.
    if (this.session && !this.auth.stillValid(this.session)) {
      this.auth.logout(this.session);
      this.session = null;
    }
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

  /**
   * The receipt for a sale is free (no reprint permission, drawer may open) only right after it was
   * made, by the person who made it, from a session that can sell. Anything else is a copy.
   */
  private isFirstPrint(saleId: number, allowPrinted = false): boolean {
    const s = this.sellAccess();
    const sale = db_get(this.db, saleId);
    if (!sale) throw new AppError('not_found', 'Sale not found.');
    const age = this.now() - Date.parse(sale.created_at);
    const recent = age > -60_000 && age < 5 * 60_000;
    return (allowPrinted || sale.print_count === 0) && sale.cashier_id === s.userId && recent;
  }

  private printSettings(): PrintSettings {
    const s = getSettings(this.db);
    return { ...s.printer, ...s.receipt };
  }

  private receiptHtml(doc: ReceiptDoc): string {
    const s = getSettings(this.db);
    return buildReceiptHtml(doc, { ...s.receipt, paperWidthMm: s.printer.paperWidthMm }, {
      store: s.store,
      logoDataUrl: this.platform.readLogoDataUrl(),
      currency: s.region.currency,
      digits: s.region.digits,
      now: new Date(this.now()).toISOString(),
    });
  }

  private print(doc: ReceiptDoc, openDrawer: boolean): Promise<void> {
    return this.platform.printReceipt(this.receiptHtml(doc), this.printSettings(), { openDrawer }).catch((e: unknown) => {
      throw new AppError('conflict', e instanceof Error ? e.message : 'The printer did not print.');
    });
  }

  /** The till: anyone who may make sales. */
  private sellAccess(): Session {
    return this.anyOf(['sale.create']);
  }

  private anyOf(actions: ActionKey[]): Session {
    const s = this.requireSession();
    if (!actions.some((x) => sessionLevel(this.db, s, x) !== 'denied')) {
      throw new AppError('denied', 'You don’t have access to this.', { action: actions[0] });
    }
    return s;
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

  /** The item list: the stock room (owner by default), or label printing, which browses items to print. */
  private stockAccess(): Session {
    const s = this.requireSession();
    if (sessionLevel(this.db, s, 'inventory.view') === 'allowed' || sessionLevel(this.db, s, 'barcode.print_labels') === 'allowed') return s;
    return this.anyOf(['inventory.view']);
  }

  /** Cost prices are shown to people who can change them or see profit; never in privacy view. */
  private canSeeCost(): boolean {
    const s = this.requireSession();
    if (hidesFigures(s)) return false;
    return sessionLevel(this.db, s, 'product.edit_cost') !== 'denied' || sessionLevel(this.db, s, 'report.view_profit') === 'allowed';
  }

  /** Ends whoever is signed in. Even if recording it fails, nobody stays signed in. */
  signOut(): void {
    const s = this.session;
    this.session = null;
    this.receiptsApprovedFor = null;
    if (s) {
      try {
        this.auth.logout(s);
      } catch {
        /* the session is already gone from the till */
      }
    }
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
      store: this.store,
    };
  }

  async call<M extends ApiMethod>(method: M, args: ApiArgs<M>): Promise<ApiResult<ApiReturn<M>>> {
    const handler = this.handlers[method] as Handler<M> | undefined;
    if (!handler) return { ok: false, error: { code: 'not_found', message: `Unknown request: ${String(method)}` } };
    // Payroll and the summary account are Hosam Fashion's only.
    if (this.store !== 'hosam' && /^(payroll|summary)\./.test(method)) {
      return { ok: false, error: { code: 'denied', message: 'You don’t have access to this.' } };
    }
    // The summary view reaches nothing but its own screen.
    if (this.session?.mode === 'privacy' && !SUMMARY_METHODS.has(method)) {
      return { ok: false, error: { code: 'denied', message: 'You don’t have access to this.' } };
    }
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

/** All the hidden summary account may call. */
const SUMMARY_METHODS: ReadonlySet<string> = new Set(['app.status', 'auth.login', 'auth.logout', 'session.touch', 'summary.view', 'access.levels']);

/** Items for the till's product grid, grouped by item with their sizes and colors. */
function posProducts(db: Db, categoryId: number | null, search: string): PosProduct[] {
  const where = ['p.is_active = 1', 'v.is_active = 1'];
  const params: (string | number)[] = [];
  if (categoryId) {
    where.push('(p.category_id = ? OR p.category_id IN (SELECT id FROM categories WHERE parent_id = ?))');
    params.push(categoryId, categoryId);
  }
  const q = search.trim().slice(0, 80);
  if (q) {
    const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    where.push("(v.barcode = ? OR p.name_en LIKE ? ESCAPE '\\' OR p.name_ar LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\')");
    params.push(q, like, like, like);
  }
  const rows = db.all<{ product_id: number; category_id: number; name_en: string; name_ar: string; id: number; size: string; color: string; barcode: string; price_fils: number; qty_on_hand: number }>(
    `SELECT p.id AS product_id, p.category_id, p.name_en, p.name_ar, v.id, v.size, v.color, v.barcode, v.price_fils, v.qty_on_hand
       FROM products p JOIN product_variants v ON v.product_id = p.id
      WHERE ${where.join(' AND ')}
      ORDER BY p.name_en, p.id, v.id
      LIMIT 1500`,
    ...params,
  );
  const out: PosProduct[] = [];
  for (const r of rows) {
    let p = out[out.length - 1];
    if (!p || p.productId !== r.product_id) {
      if (out.length >= 120) break;
      p = { productId: r.product_id, categoryId: r.category_id, nameEn: r.name_en, nameAr: r.name_ar, variants: [] };
      out.push(p);
    }
    p.variants.push({ variantId: r.id, size: r.size, color: r.color, barcode: r.barcode, priceFils: r.price_fils, qtyOnHand: r.qty_on_hand });
  }
  return out;
}

function db_get(db: Db, saleId: number) {
  return db.get<{ print_count: number; cashier_id: number; created_at: string }>('SELECT print_count, cashier_id, created_at FROM sales WHERE id = ?', saleId);
}

/** Report tables as one Excel sheet each, with the report's title and period on top. */
function tablesToSheets(title: string, period: string, tables: Table[]): Sheet[] {
  return tables.map((tb) => {
    const rows: Cell[][] = [[{ v: title, bold: true }], [period], [], tb.columns.map((c) => ({ v: c, bold: true }) as Cell)];
    const toCell = (c: Table['rows'][number][number]): Cell => {
      if (c && typeof c === 'object') {
        if ('money' in c) return { v: c.money / 1000, fmt: 'money' };
        if ('pct' in c) return { v: c.pct, fmt: 'pct' };
        return { v: c.int, fmt: 'int' };
      }
      return cellValue(c);
    };
    for (const r of tb.rows) rows.push(r.map(toCell));
    if (tb.total) rows.push(tb.total.map((c, i) => (i === 0 && typeof c === 'string' ? { v: c, bold: true } : toCell(c))));
    return { name: tb.title, widths: tb.widths, rows };
  });
}

/**
 * Privacy view shows reduced figures (and no cost or cash counts). Duress deliberately does NOT: every
 * screen must look exactly as usual, or the person forcing the owner could tell (only exports, backups
 * and staff/settings changes are quietly blocked, and the alarm is kept out of sight).
 */
function hidesFigures(s: { mode: string }): boolean {
  return s.mode === 'privacy';
}
