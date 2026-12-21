// Shared inventory types, size presets and common colors.

export interface Category {
  id: number;
  parentId: number | null;
  nameEn: string;
  nameAr: string;
  iconKey: string;
  color: string;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  notes: string;
  isActive: boolean;
}

export interface Variant {
  id: number;
  productId: number;
  size: string;
  color: string;
  barcode: string;
  /** Null when the person may not see cost prices. */
  costFils: number | null;
  priceFils: number;
  qtyOnHand: number;
  /** Units kept in the outside storage: not in the shop and not for sale. */
  qtyOutside: number;
  reorderLevel: number;
  isActive: boolean;
}

export interface Product {
  id: number;
  categoryId: number;
  nameEn: string;
  nameAr: string;
  type: string;
  brand: string;
  supplierId: number | null;
  notes: string;
  isActive: boolean;
  variants: Variant[];
}

/** One row in the items list: a size/color of an item, with its item's details. */
export interface StockRow {
  variantId: number;
  productId: number;
  categoryId: number;
  nameEn: string;
  nameAr: string;
  type: string;
  brand: string;
  size: string;
  color: string;
  barcode: string;
  costFils: number | null;
  priceFils: number;
  qtyOnHand: number;
  /** Units in the outside storage. */
  qtyOutside: number;
  /** Pieces sold since added, less returns (in the Items list). */
  soldQty?: number;
  reorderLevel: number;
  isActive: boolean;
}

export interface VariantInput {
  /** Existing variant id, or null for a new size/color. */
  id: number | null;
  size: string;
  color: string;
  /** Empty = generate an in-store barcode. */
  barcode: string;
  costFils: number;
  priceFils: number;
  reorderLevel: number;
  /** Only for new variants: starting stock, recorded as an opening movement. */
  openingQty?: number;
  /** Only for new variants: units put straight into the outside storage. */
  openingOutside?: number;
  isActive?: boolean;
}

export interface ProductInput {
  categoryId: number;
  nameEn: string;
  nameAr: string;
  type: string;
  brand: string;
  supplierId: number | null;
  notes: string;
  variants: VariantInput[];
}

export type MovementReason =
  | 'sale' | 'return' | 'receive' | 'adjust' | 'count' | 'damaged' | 'lost' | 'import' | 'opening'
  // Outside storage
  | 'storage_add' | 'storage_bring_in' | 'storage_adjust';

/** A line for adding to, or bringing in from, the outside storage. */
export interface StorageLine {
  variantId: number;
  qty: number;
  /** Only when adding to storage; ignored when the person can't see costs. */
  unitCostFils?: number;
}
export const ADJUST_REASONS = ['adjust', 'damaged', 'lost'] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];

export interface Movement {
  id: number;
  at: string;
  variantId: number;
  qtyChange: number;
  qtyAfter: number;
  reason: MovementReason;
  refType: string | null;
  refId: number | null;
  note: string;
  userName: string | null;
  approverName: string | null;
  /** Where the change happened. */
  location: 'store' | 'outside';
}

export interface ReceiveLine {
  variantId: number;
  qty: number;
  unitCostFils: number;
}

export interface ImportRowResult {
  line: number;
  ok: boolean;
  message?: string;
  action?: 'create' | 'update';
  barcode?: string;
}

export interface ImportPreview {
  rows: ImportRowResult[];
  creates: number;
  updates: number;
  errors: number;
  newCategories: string[];
}

export interface SizePreset {
  id: string;
  nameEn: string;
  nameAr: string;
  values: string[];
  custom?: boolean;
}

const range = (from: number, to: number, step = 1) => {
  const out: string[] = [];
  for (let n = from; n <= to; n += step) out.push(String(n));
  return out;
};

export const BUILTIN_SIZE_PRESETS: SizePreset[] = [
  { id: 'letters', nameEn: 'Letters (XS–5XL)', nameAr: 'أحرف (XS–5XL)', values: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL'] },
  { id: 'waist', nameEn: 'Waist (26–50)', nameAr: 'الخصر (٢٦–٥٠)', values: range(26, 50) },
  { id: 'eu', nameEn: 'EU clothing (32–60)', nameAr: 'مقاسات أوروبية (٣٢–٦٠)', values: range(32, 60, 2) },
  { id: 'us_women', nameEn: 'US women (0–24)', nameAr: 'نسائي أمريكي (٠–٢٤)', values: range(0, 24, 2) },
  { id: 'uk_women', nameEn: 'UK women (4–28)', nameAr: 'نسائي بريطاني (٤–٢٨)', values: range(4, 28, 2) },
  {
    id: 'kids',
    nameEn: 'Kids (0 months–16 years)',
    nameAr: 'أطفال (٠ شهر–١٦ سنة)',
    values: ['0-3M', '3-6M', '6-9M', '9-12M', '12-18M', '18-24M', '2Y', '3Y', '4Y', '5Y', '6Y', '7Y', '8Y', '9Y', '10Y', '11Y', '12Y', '13Y', '14Y', '15Y', '16Y'],
  },
  { id: 'shoes_eu', nameEn: 'Shoes EU (16–48)', nameAr: 'أحذية أوروبية (١٦–٤٨)', values: range(16, 48) },
  { id: 'one_size', nameEn: 'One size', nameAr: 'مقاس واحد', values: ['One size'] },
];

export interface ColorOption {
  en: string;
  ar: string;
  hex: string;
}

export const COMMON_COLORS: ColorOption[] = [
  { en: 'Black', ar: 'أسود', hex: '#111111' },
  { en: 'White', ar: 'أبيض', hex: '#FFFFFF' },
  { en: 'Grey', ar: 'رمادي', hex: '#8C8C8C' },
  { en: 'Navy', ar: 'كحلي', hex: '#1F2A4D' },
  { en: 'Blue', ar: 'أزرق', hex: '#2D5DB8' },
  { en: 'Light blue', ar: 'أزرق فاتح', hex: '#9CC3E8' },
  { en: 'Red', ar: 'أحمر', hex: '#C62828' },
  { en: 'Burgundy', ar: 'خمري', hex: '#6D1A2C' },
  { en: 'Pink', ar: 'وردي', hex: '#F2A1B8' },
  { en: 'Purple', ar: 'بنفسجي', hex: '#6A3D9A' },
  { en: 'Green', ar: 'أخضر', hex: '#2E7D32' },
  { en: 'Olive', ar: 'زيتي', hex: '#6B6B2A' },
  { en: 'Yellow', ar: 'أصفر', hex: '#F2C94C' },
  { en: 'Orange', ar: 'برتقالي', hex: '#E67E22' },
  { en: 'Brown', ar: 'بني', hex: '#6D4C35' },
  { en: 'Beige', ar: 'بيج', hex: '#D9C7A7' },
  { en: 'Khaki', ar: 'كاكي', hex: '#B9A66E' },
  { en: 'Cream', ar: 'كريمي', hex: '#F3EAD3' },
  { en: 'Gold', ar: 'ذهبي', hex: '#C9A13B' },
  { en: 'Silver', ar: 'فضي', hex: '#BFC4CA' },
];

export const CSV_COLUMNS = [
  'barcode',
  'name_en',
  'name_ar',
  'category',
  'type',
  'brand',
  'size',
  'color',
  'cost',
  'price',
  'qty',
  'reorder_level',
] as const;
