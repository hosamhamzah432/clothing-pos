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
  Supplier,
} from './inventory.ts';
import type { CountLine, CountSummary } from './counts.ts';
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
    args: { search?: string; categoryId?: number | null; lowStock?: boolean; includeArchived?: boolean; limit?: number; offset?: number };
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
  'labels.print': { args: WithApproval & { html: string }; result: { printed: boolean } };
}

export type ApiMethod = keyof ApiMethods;
export type ApiArgs<M extends ApiMethod> = ApiMethods[M]['args'];
export type ApiReturn<M extends ApiMethod> = ApiMethods[M]['result'];
