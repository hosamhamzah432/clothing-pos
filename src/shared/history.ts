// Receipts list, items sold and item details: shapes shared by the main process and the screens.
import type { PaymentMethod } from './sales.ts';
import type { DateRange } from './reports.ts';

export interface ReceiptListRow {
  id: number;
  receiptNo: number;
  createdAt: string;
  cashierName: string;
  repName: string;
  customerName: string;
  itemsCount: number;
  methods: PaymentMethod[];
  totalFils: number;
  status: 'completed' | 'voided';
  /** Value returned against this receipt so far (any date). */
  returnedFils: number;
  returned: 'none' | 'partial' | 'full';
}

export interface ReceiptList {
  range: DateRange;
  /** False when the person sees only the receipts they made or were credited with. */
  all: boolean;
  /** The list stops at 2000 receipts; the totals still cover the whole period. */
  truncated: boolean;
  rows: ReceiptListRow[];
  /** Totals for completed sales and returns made in the period (filters applied to rows only). */
  totals: {
    receipts: number;
    voided: number;
    salesFils: number;
    refundsFils: number;
    netFils: number;
    byMethod: { method: PaymentMethod; salesFils: number }[];
  };
  people: { id: number; name: string }[];
}

export interface ReceiptQuery {
  range: DateRange;
  search?: string;
  userId?: number | null;
  method?: PaymentMethod | null;
}

export interface SoldRow {
  /** v<variant id>, p<product id> (grouped) or q:<name> (quick buttons without an item). */
  key: string;
  productId: number | null;
  categoryId: number | null;
  nameEn: string;
  nameAr: string;
  size: string;
  color: string;
  barcode: string;
  soldQty: number;
  returnedQty: number;
  netQty: number;
  /** Sales less returns, tax included, after discounts. */
  salesFils: number;
  avgPriceFils: number;
  costFils: number | null;
  profitFils: number | null;
}

export interface ItemsSold {
  range: DateRange;
  grouped: boolean;
  rows: SoldRow[];
  totals: { soldQty: number; returnedQty: number; netQty: number; salesFils: number; costFils: number | null; profitFils: number | null };
  categories: { id: number; nameEn: string; nameAr: string }[];
}

export interface ItemBatch {
  at: string;
  /** Where the stock came from. */
  kind: 'opening' | 'receive' | 'import' | 'from_storage' | 'into_storage';
  variantLabel: string;
  qty: number;
  unitCostFils: number | null;
  note: string;
  userName: string | null;
}

export interface ItemVariantStats {
  variantId: number;
  size: string;
  color: string;
  barcode: string;
  priceFils: number;
  costFils: number | null;
  qtyOnHand: number;
  qtyOutside: number;
  soldQty: number;
  returnedQty: number;
  salesFils: number;
}

export interface ItemDetails {
  productId: number;
  nameEn: string;
  nameAr: string;
  categoryNameEn: string;
  categoryNameAr: string;
  createdAt: string;
  canSeeCost: boolean;
  variants: ItemVariantStats[];
  batches: ItemBatch[];
  stock: { shopUnits: number; outsideUnits: number; costFils: number | null; retailFils: number };
  sales: {
    soldQty: number;
    returnedQty: number;
    netQty: number;
    salesFils: number;
    avgPriceFils: number;
    /** Average discount per piece sold, from the list price. */
    avgDiscountFils: number;
    profitFils: number | null;
    avgProfitFils: number | null;
    /** Profit as a share of sales (before tax), basis points. */
    marginBp: number | null;
  };
  firstSaleAt: string | null;
  lastSaleAt: string | null;
  daysSinceLastSale: number | null;
  last30Qty: number;
  /** sold ÷ (sold + in stock), basis points. */
  sellThroughBp: number | null;
  /** Days the shop stock lasts at the last 30 days' pace; null when nothing sold lately. */
  daysOfStock: number | null;
  /** Net pieces sold per month for the last 12 months (oldest first), YYYY-MM. */
  monthly: { month: string; qty: number }[];
}
