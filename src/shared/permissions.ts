// Every action in the system that can be allowed, need approval, or be blocked per role.
// Labels live in the renderer's translation files under "actions.<key>".

export type Level = 'allowed' | 'approval' | 'denied';
export const LEVELS: readonly Level[] = ['allowed', 'approval', 'denied'];

export type BuiltinRoleKey = 'admin' | 'manager' | 'sales_rep';

export const ACTION_GROUPS = [
  'sales',
  'refunds_cash',
  'inventory',
  'reports',
  'expenses',
  'users',
  'settings',
  'hardware',
  'backup',
  'remote',
] as const;
export type ActionGroup = (typeof ACTION_GROUPS)[number];

export const ACTIONS = [
  // Sales
  { key: 'sale.create', group: 'sales' },
  { key: 'sale.hold', group: 'sales' },
  { key: 'sale.quick_button', group: 'sales' },
  { key: 'sale.attach_customer', group: 'sales' },
  { key: 'sale.void_line', group: 'sales' },
  { key: 'sale.void_sale', group: 'sales' },
  { key: 'sale.discount_line', group: 'sales' },
  { key: 'sale.discount_cart', group: 'sales' },
  { key: 'sale.discount_over_limit', group: 'sales' },
  { key: 'sale.price_override', group: 'sales' },
  { key: 'sale.reprint_receipt', group: 'sales' },
  // Refunds & cash
  { key: 'refund.create', group: 'refunds_cash' },
  { key: 'refund.after_window', group: 'refunds_cash' },
  { key: 'exchange.create', group: 'refunds_cash' },
  { key: 'cash.back', group: 'refunds_cash' },
  { key: 'cash.pay_out', group: 'refunds_cash' },
  { key: 'cash.pay_in', group: 'refunds_cash' },
  { key: 'cash.open_drawer_no_sale', group: 'refunds_cash' },
  { key: 'shift.open', group: 'refunds_cash' },
  { key: 'shift.x_report', group: 'refunds_cash' },
  { key: 'shift.close_z', group: 'refunds_cash' },
  // Inventory
  { key: 'inventory.view', group: 'inventory' },
  { key: 'storage.manage', group: 'inventory' },
  { key: 'category.manage', group: 'inventory' },
  { key: 'product.create', group: 'inventory' },
  { key: 'product.edit', group: 'inventory' },
  { key: 'product.edit_cost', group: 'inventory' },
  { key: 'product.edit_price', group: 'inventory' },
  { key: 'product.delete', group: 'inventory' },
  { key: 'stock.receive', group: 'inventory' },
  { key: 'stock.adjust', group: 'inventory' },
  { key: 'stock.count_start', group: 'inventory' },
  { key: 'stock.count_apply', group: 'inventory' },
  { key: 'barcode.print_labels', group: 'inventory' },
  { key: 'inventory.import', group: 'inventory' },
  { key: 'inventory.export', group: 'inventory' },
  // Reports
  { key: 'report.view_sales_totals', group: 'reports' },
  { key: 'sales.view_receipts', group: 'reports' },
  { key: 'report.view_profit', group: 'reports' },
  { key: 'report.view_by_rep', group: 'reports' },
  { key: 'report.view_inventory_value', group: 'reports' },
  { key: 'report.view_discrepancies', group: 'reports' },
  { key: 'report.export', group: 'reports' },
  { key: 'audit.view', group: 'reports' },
  // Expenses
  { key: 'expense.create', group: 'expenses' },
  { key: 'expense.edit', group: 'expenses' },
  { key: 'expense.delete', group: 'expenses' },
  { key: 'expense.manage_categories', group: 'expenses' },
  { key: 'payroll.manage', group: 'expenses' },
  // Users
  { key: 'user.manage', group: 'users' },
  { key: 'role.manage', group: 'users' },
  { key: 'permission.edit', group: 'users' },
  { key: 'special_codes.manage', group: 'users' },
  // Settings
  { key: 'settings.store', group: 'settings' },
  { key: 'settings.receipt', group: 'settings' },
  { key: 'settings.theme', group: 'settings' },
  { key: 'settings.quick_buttons', group: 'settings' },
  { key: 'settings.language', group: 'settings' },
  // Hardware
  { key: 'hardware.configure', group: 'hardware' },
  { key: 'hardware.test_print', group: 'hardware' },
  // Backup
  { key: 'backup.run', group: 'backup' },
  { key: 'backup.configure', group: 'backup' },
  { key: 'backup.restore', group: 'backup' },
  // Remote
  { key: 'remote.configure', group: 'remote' },
  { key: 'remote.view', group: 'remote' },
  { key: 'remote.actions', group: 'remote' },
] as const satisfies readonly { key: string; group: ActionGroup }[];

export type ActionKey = (typeof ACTIONS)[number]['key'];

const ACTION_KEYS = new Set<string>(ACTIONS.map((a) => a.key));
export function isActionKey(key: string): key is ActionKey {
  return ACTION_KEYS.has(key);
}

// Defaults for a new store. The owner can change every one of these in Settings → Permissions.
const MANAGER_DEFAULTS: Partial<Record<ActionKey, Level>> = {
  'sale.create': 'allowed',
  'sale.hold': 'allowed',
  'sale.quick_button': 'allowed',
  'sale.attach_customer': 'allowed',
  'sale.void_line': 'allowed',
  'sale.void_sale': 'allowed',
  'sale.discount_line': 'allowed',
  'sale.discount_cart': 'allowed',
  'sale.reprint_receipt': 'allowed',
  'exchange.create': 'allowed',
  'cash.pay_in': 'allowed',
  'shift.open': 'allowed',
  'shift.x_report': 'allowed',
  'shift.close_z': 'allowed',
  'barcode.print_labels': 'allowed',
  'report.view_sales_totals': 'allowed',
  'sales.view_receipts': 'allowed',
  'report.view_by_rep': 'allowed',
  'report.view_discrepancies': 'allowed',
  'expense.create': 'allowed',
  'expense.edit': 'allowed',
  'hardware.test_print': 'allowed',
  'backup.run': 'allowed',
  // Denied outright for managers by default (the stock room is the owner's)
  'inventory.view': 'denied',
  'storage.manage': 'denied',
  'category.manage': 'denied',
  'product.create': 'denied',
  'product.edit': 'denied',
  'product.edit_cost': 'denied',
  'product.edit_price': 'denied',
  'product.delete': 'denied',
  'stock.receive': 'denied',
  'stock.adjust': 'denied',
  'stock.count_start': 'denied',
  'stock.count_apply': 'denied',
  'inventory.import': 'denied',
  'inventory.export': 'denied',
  'user.manage': 'denied',
  'role.manage': 'denied',
  'permission.edit': 'denied',
  'special_codes.manage': 'denied',
  'backup.restore': 'denied',
  'remote.configure': 'denied',
  'remote.actions': 'denied',
  // Everything else: needs approval
};

const SALES_REP_DEFAULTS: Partial<Record<ActionKey, Level>> = {
  'sale.create': 'allowed',
  'sale.hold': 'allowed',
  'sale.quick_button': 'allowed',
  'sale.attach_customer': 'allowed',
  'shift.open': 'allowed',
  'hardware.test_print': 'allowed',
  // Needs an admin code each time
  'sale.void_line': 'approval',
  'sale.void_sale': 'approval',
  'sale.discount_line': 'approval',
  'sale.discount_cart': 'approval',
  'sale.discount_over_limit': 'approval',
  'sale.price_override': 'approval',
  'sale.reprint_receipt': 'approval',
  'refund.create': 'approval',
  'refund.after_window': 'approval',
  'exchange.create': 'approval',
  'cash.back': 'approval',
  'cash.pay_out': 'approval',
  'cash.pay_in': 'approval',
  'cash.open_drawer_no_sale': 'approval',
  'shift.x_report': 'approval',
  'shift.close_z': 'approval',
  'report.view_sales_totals': 'approval',
  'sales.view_receipts': 'approval',
  'barcode.print_labels': 'approval',
  'expense.create': 'approval',
  // Everything else: not allowed
};

/** Only the owner (admin) can ever do these; they cannot be given to another role. */
export const OWNER_ONLY_ACTIONS: ReadonlySet<ActionKey> = new Set<ActionKey>(['payroll.manage', 'special_codes.manage']);

export function defaultLevel(roleKey: string | null, action: ActionKey): Level {
  switch (roleKey) {
    case 'admin':
      return 'allowed';
    case 'manager':
      return MANAGER_DEFAULTS[action] ?? 'approval';
    case 'sales_rep':
      return SALES_REP_DEFAULTS[action] ?? 'denied';
    default:
      return 'denied';
  }
}

/** The summary view (the hidden account) can do nothing in the app; it only has its own summary screen. */
export const PRIVACY_VIEW_ACTIONS: ReadonlySet<ActionKey> = new Set<ActionKey>();
