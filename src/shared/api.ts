// The contract between the screen (renderer) and the main process.
import type { ActionKey, Level } from './permissions.ts';
import type {
  AdjustReason,
  Category,
  ImportPreview,
  Movement,
  Product,
  ProductInput,
  ReceiveLine,
  SizePreset,
  StockRow,
  StorageLine,
  Supplier,
} from './inventory.ts';
import type { PayrollEntry, PayrollInput } from './payroll.ts';
import type { ItemDetails, ItemsSold, ReceiptList } from './history.ts';
import type { CountLine, CountSummary } from './counts.ts';
import type { ChecksReport } from './checks.ts';
import type { PairingInfo, PhoneToday, RemoteStatus } from './phone.ts';
import type { BackupInfo, BackupSource, BackupStatus } from './backup.ts';
import type { DateRange, Expense, ExpenseCategory, ExpenseInput, SalesReport, StockValueReport, SummaryViewData } from './reports.ts';
import type { ApprovalScope, HeldSale, PaymentMethod, QuickButton, Receipt, RefundMethod, RefundResult, SaleInput, ShiftReport } from './sales.ts';

export interface OpenShiftInfo {
  id: number;
  openedAt: string;
  openedBy: string;
  openingCashFils: number;
}

export interface PosProduct {
  productId: number;
  categoryId: number;
  nameEn: string;
  nameAr: string;
  variants: { variantId: number; size: string; color: string; barcode: string; priceFils: number; qtyOnHand: number }[];
}

export interface RecentSale {
  id: number;
  receiptNo: number;
  createdAt: string;
  totalFils: number;
  status: 'completed' | 'voided';
  cashierName: string;
  itemsCount: number;
}
import type {
  AppSettings,
  AppStatus,
  AuditRow,
  Language,
  RoleRow,
  Session,
  SettingsKey,
  UserRow,
} from './types.ts';

/** Any request may carry an approval code when the action needs one. */
export interface WithApproval {
  approvalCode?: string | null;
}

export interface ApiMethods {
  'app.status': { args: void; result: AppStatus };
  'setup.run': {
    args: { storeName: string; storeNameAr: string; phone: string; language: Language; adminName: string; adminUsername?: string; adminCode: string };
    result: AppStatus;
  };
  'setup.counter': { args: { storeName: string; storeNameAr: string; phone: string; language: Language; ownerCode: string }; result: AppStatus };
  'auth.counterLogin': { args: void; result: AppStatus };
  'auth.login': { args: { username: string; code: string }; result: AppStatus };
  'auth.logout': { args: void; result: AppStatus };
  'auth.usernameFor': { args: { code: string }; result: { username: string } };
  'auth.phoneLogin': { args: { userId: number; pin: string }; result: AppStatus };
  'phone.people': { args: void; result: { id: number; name: string }[] };
  'access.levels': { args: { actions: ActionKey[] }; result: Record<string, Level> };

  'settings.update': { args: WithApproval & { key: SettingsKey; value: AppSettings[SettingsKey] }; result: AppSettings };
  'settings.chooseLogo': { args: WithApproval; result: { logoDataUrl: string | null } };
  'settings.removeLogo': { args: WithApproval; result: { logoDataUrl: null } };

  'users.list': { args: WithApproval; result: UserRow[] };
  'users.create': {
    args: WithApproval & { name: string; username?: string; roleId: number; language: Language; commissionBp: number; code: string };
    result: UserRow[];
  };
  'users.update': {
    args: WithApproval & { id: number; name: string; username?: string; roleId: number; language: Language; commissionBp: number; isActive: boolean };
    result: UserRow[];
  };
  'users.changeCode': { args: WithApproval & { id: number; code: string }; result: UserRow[] };

  'roles.list': { args: WithApproval; result: RoleRow[] };
  'roles.create': { args: WithApproval & { nameEn: string; nameAr: string; copyFromRoleId: number | null }; result: RoleRow[] };
  'roles.rename': { args: WithApproval & { id: number; nameEn: string; nameAr: string }; result: RoleRow[] };
  'roles.delete': { args: WithApproval & { id: number }; result: RoleRow[] };
  'roles.setLevel': { args: WithApproval & { roleId: number; action: ActionKey; level: Level }; result: RoleRow[] };

  'summary.status': { args: WithApproval; result: { username: string; set: boolean; enabled: boolean } };
  'summary.save': {
    args: WithApproval & { username?: string; password?: string | null; enabled?: boolean };
    result: { username: string; set: boolean; enabled: boolean };
  };
  'summary.view': { args: { range: DateRange }; result: SummaryViewData };

  'payroll.people': { args: void; result: { id: number; name: string; isActive: boolean }[] };
  'payroll.list': { args: { period?: string | null }; result: PayrollEntry[] };
  'payroll.add': { args: WithApproval & { entry: PayrollInput }; result: PayrollEntry };
  'payroll.delete': { args: { id: number; reason: string }; result: { ok: true } };

  'audit.list': {
    args: WithApproval & { from?: string; to?: string; userId?: number; actionPrefix?: string; limit?: number; offset?: number };
    result: { rows: AuditRow[]; total: number };
  };

  'session.touch': { args: void; result: { session: Session | null } };

  // Inventory
  'inv.categories': { args: { includeArchived?: boolean }; result: Category[] };
  'inv.saveCategory': {
    args: WithApproval & { id: number | null; parentId: number | null; nameEn: string; nameAr: string; iconKey: string; color: string; sortOrder: number };
    result: Category[];
  };
  'inv.setCategoryActive': { args: WithApproval & { id: number; active: boolean }; result: Category[] };
  'inv.suppliers': { args: void; result: Supplier[] };
  'inv.saveSupplier': { args: WithApproval & { id: number | null; name: string; phone: string; notes: string; isActive: boolean }; result: Supplier[] };
  'inv.sizePresets': { args: void; result: SizePreset[] };
  'inv.saveSizePreset': { args: WithApproval & { name: string; values: string[] }; result: SizePreset[] };
  'inv.deleteSizePreset': { args: WithApproval & { id: string }; result: SizePreset[] };
  'inv.stock': {
    args: { search?: string; categoryId?: number | null; lowStock?: boolean; outside?: boolean; includeArchived?: boolean; limit?: number; offset?: number; sort?: 'name' | 'qty' | 'sold' | 'price'; desc?: boolean };
    result: { rows: StockRow[]; total: number; canSeeCost: boolean };
  };
  'inv.product': { args: { id: number }; result: { product: Product; canSeeCost: boolean } };
  'inv.generateBarcodes': { args: { count: number }; result: string[] };
  'inv.findBarcode': { args: { barcode: string }; result: StockRow | null };
  'inv.saveProduct': { args: WithApproval & { id: number | null; product: ProductInput }; result: { id: number } };
  'inv.setProductActive': { args: WithApproval & { id: number; active: boolean }; result: { id: number } };
  'inv.receive': {
    args: WithApproval & { supplierId: number | null; reference: string; notes: string; lines: ReceiveLine[] };
    result: { purchaseId: number };
  };
  'inv.adjust': {
    args: WithApproval & { variantId: number; reason: AdjustReason; newQty?: number; qty?: number; note: string };
    result: { qtyOnHand: number };
  };
  'inv.movements': { args: { variantId: number }; result: Movement[] };
  'storage.add': { args: WithApproval & { lines: StorageLine[]; note?: string }; result: { ok: true } };
  'storage.bringIn': { args: WithApproval & { lines: StorageLine[]; note?: string }; result: { ok: true } };
  'storage.setQty': { args: WithApproval & { variantId: number; qty: number; note: string }; result: { qtyOutside: number } };
  'inv.exportCsv': { args: WithApproval; result: { csv: string } };
  'inv.importPreview': { args: WithApproval & { csv: string }; result: ImportPreview };
  'inv.importApply': { args: WithApproval & { csv: string }; result: ImportPreview };
  'count.list': { args: void; result: CountSummary[] };
  'count.get': { args: { id: number; filter: 'all' | 'uncounted' | 'differences' }; result: { summary: CountSummary; lines: CountLine[]; canApply: boolean } };
  'count.start': { args: WithApproval & { scope: 'full' | 'category'; categoryId: number | null; note: string }; result: { id: number } };
  'count.scan': { args: { id: number; barcode: string }; result: { variantId: number } };
  'count.set': { args: { id: number; variantId: number; qty: number | null }; result: { ok: true } };
  'count.apply': { args: WithApproval & { id: number; uncountedAsZero: boolean }; result: { ok: true } };
  'count.cancel': { args: WithApproval & { id: number }; result: { ok: true } };
  // Selling
  'shift.current': { args: void; result: { shift: OpenShiftInfo | null } };
  'shift.open': { args: WithApproval & { openingCashFils: number }; result: { shift: OpenShiftInfo } };
  'shift.cash': { args: WithApproval & { kind: 'pay_in' | 'pay_out' | 'cash_back' | 'no_sale'; amountFils: number; reason: string }; result: { ok: true } };
  'shift.report': { args: WithApproval & { shiftId?: number }; result: ShiftReport };
  'shift.close': { args: WithApproval & { countedCashFils: number; note: string }; result: ShiftReport };
  'shift.list': { args: WithApproval; result: { id: number; openedAt: string; closedAt: string | null; openedBy: string }[] };
  'pos.products': { args: { categoryId?: number | null; search?: string }; result: PosProduct[] };
  'pos.quickButtons': { args: void; result: QuickButton[] };
  'sale.authorize': { args: WithApproval & { actions: ActionKey[]; detail?: string; scope?: ApprovalScope | null }; result: { token: string | null } };
  'sale.complete': { args: WithApproval & { sale: SaleInput; tokens: string[] }; result: Receipt };
  'sale.find': { args: { receiptNo: number }; result: Receipt };
  'sale.recent': { args: void; result: RecentSale[] };
  'sale.void': { args: WithApproval & { saleId: number }; result: Receipt };
  'refund.create': {
    args: WithApproval & { saleId: number; items: { saleItemId: number; qty: number; restock: boolean }[]; method: RefundMethod; reason: string; exchange: boolean };
    result: RefundResult;
  };
  'credit.check': { args: { code: string }; result: { code: string; balanceFils: number } | null };
  'rep.identify': { args: { code: string }; result: { id: number; name: string } };
  'held.list': { args: void; result: HeldSale[] };
  'held.hold': { args: WithApproval & { label: string; cart: unknown }; result: HeldSale[] };
  'held.resume': { args: WithApproval & { id: number }; result: { cart: unknown } };
  'qb.list': { args: void; result: QuickButton[] };
  'qb.save': {
    args: WithApproval & { id: number | null; labelEn: string; labelAr: string; amountFils: number; categoryId: number | null; color: string; sortOrder: number; isActive: boolean };
    result: QuickButton[];
  };
  // Printing
  'print.printers': { args: void; result: { name: string; isDefault: boolean }[] };
  'print.test': { args: WithApproval; result: { ok: true } };
  'print.testDrawer': { args: WithApproval; result: { ok: true } };
  'print.sale': { args: WithApproval & { saleId: number; receipt: boolean }; result: { printed: boolean; drawer: boolean } };
  'print.salePdf': { args: WithApproval & { saleId: number }; result: { path: string | null } };
  'print.refund': { args: { refundNo: number }; result: { ok: true } };
  'print.shift': { args: WithApproval & { shiftId: number }; result: { ok: true } };
  'labels.print': { args: WithApproval & { html: string; printer?: string | null; pageMm?: { w: number; h: number } | null }; result: { printed: boolean } };
  'labels.printDirect': {
    args: WithApproval & { printer: string; widthMm: number; heightMm: number; gapMm: number; flip: boolean; labels: { html: string; copies: number }[] };
    result: { printed: true };
  };
  'labels.printers': { args: WithApproval; result: { name: string; isDefault: boolean }[] };
  // Reports
  'report.access': { args: void; result: ReportAccessInfo };
  'report.sales': { args: WithApproval & { range: DateRange }; result: SalesReport };
  'report.stock': { args: WithApproval; result: StockValueReport };
  // Backups
  'backup.status': { args: void; result: BackupStatus };
  'backup.run': { args: WithApproval; result: { local: BackupInfo | null; external: 'copied' | 'not_set' | 'not_connected' | 'failed' } };
  'backup.chooseFolder': { args: WithApproval; result: BackupStatus };
  'backup.configure': { args: WithApproval & { externalDir?: null; keepLocal?: number; keepExternal?: number }; result: BackupStatus };
  'backup.setPassword': { args: WithApproval & { password: string | null }; result: BackupStatus };
  'backup.pickFile': { args: WithApproval; result: BackupInfo | null };
  'backup.check': { args: WithApproval & { source: BackupSource; password?: string | null }; result: BackupInfo };
  'backup.restore': { args: WithApproval & { source: BackupSource; password?: string | null }; result: BackupInfo };
  'phone.today': { args: void; result: PhoneToday };
  'remote.status': { args: WithApproval | void; result: RemoteStatus };
  'remote.cancelPair': { args: WithApproval; result: { ok: true } };
  'remote.myPin': { args: void; result: { allowed: boolean; hasPin: boolean } };
  'remote.setMyPin': { args: { pin: string | null }; result: { allowed: boolean; hasPin: boolean } };
  'remote.configure': { args: WithApproval & { enabled?: boolean; port?: number }; result: RemoteStatus };
  'remote.pair': { args: WithApproval & { address?: string | null }; result: PairingInfo };
  'remote.revoke': { args: WithApproval & { id: number }; result: RemoteStatus };
  'checks.report': { args: WithApproval & { range: DateRange }; result: ChecksReport };
  'checks.review': { args: WithApproval & { kind: string; refId: number; note: string; range: DateRange }; result: { ok: true } };
  'history.receipts': { args: WithApproval & { range: DateRange; search?: string; userId?: number | null; method?: PaymentMethod | null; all?: boolean }; result: ReceiptList };
  'history.receipt': {
    args: WithApproval & { saleId: number };
    result: { receipt: Receipt; refunds: { refundNo: number; createdAt: string; totalFils: number; method: string; userName: string }[] };
  };
  'history.itemsSold': { args: WithApproval & { range: DateRange; grouped?: boolean }; result: ItemsSold };
  'inv.itemDetails': { args: WithApproval & { productId: number }; result: ItemDetails };
  'report.export': {
    args: WithApproval & {
      kind: 'sales' | 'stock' | 'checks' | 'items';
      format: 'pdf' | 'xlsx' | 'csv';
      range?: DateRange;
      language: Language;
      /** Items sold only: as on screen. */
      grouped?: boolean;
      search?: string;
      categoryId?: number | null;
    };
    result: { path: string | null };
  };
  // Expenses
  'expense.categories': { args: void; result: ExpenseCategory[] };
  'expense.saveCategory': { args: WithApproval & { id?: number; nameEn: string; nameAr: string; icon: string; active?: boolean }; result: ExpenseCategory[] };
  'expense.list': { args: { from: string; to: string }; result: { rows: Expense[]; totalFils: number; shiftOpen: boolean } };
  'expense.save': { args: WithApproval & { expense: ExpenseInput }; result: Expense };
  'expense.delete': { args: WithApproval & { id: number; reason: string }; result: { ok: true } };
}

/** What the signed-in person may see on the Reports screen. */
export interface ReportAccessInfo {
  sales: Level;
  profit: Level;
  byRep: Level;
  stock: Level;
  export: Level;
  checks: Level;
  /** The item list (the stock room, owner only by default). */
  items: Level;
}

export type ApiMethod = keyof ApiMethods;
export type ApiArgs<M extends ApiMethod> = ApiMethods[M]['args'];
export type ApiReturn<M extends ApiMethod> = ApiMethods[M]['result'];
