// Stock count (inventory audit) types shared with the screen.

export interface CountSummary {
  id: number;
  scope: 'full' | 'category';
  categoryId: number | null;
  status: 'open' | 'applied' | 'cancelled';
  note: string;
  startedAt: string;
  startedBy: string;
  closedAt: string | null;
  closedBy: string | null;
  approvedBy: string | null;
  lines: number;
  counted: number;
  /** Lines whose counted quantity differs from expected (counted lines only). */
  differences: number;
  missingUnits: number;
  extraUnits: number;
  /** Net value of differences at cost; null when costs are hidden. */
  varianceCostFils: number | null;
}

export interface CountLine {
  variantId: number;
  productId: number;
  nameEn: string;
  nameAr: string;
  size: string;
  color: string;
  barcode: string;
  /** Null when the counter should not see expected quantities (blind count). */
  expectedQty: number | null;
  countedQty: number | null;
  varianceQty: number | null;
  varianceCostFils: number | null;
}
