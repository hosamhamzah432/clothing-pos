// Discrepancy checks: things in a period that don't add up or deserve a second look.
import type { DateRange } from './reports.ts';

export type FlagKind =
  | 'cash_short'
  | 'cash_over'
  | 'void_after_print'
  | 'void'
  | 'refund_late'
  | 'discount_over_limit'
  | 'price_cut'
  | 'no_sale'
  | 'reprint'
  | 'count_loss'
  | 'write_off'
  | 'not_restocked'
  | 'failed_codes'
  | 'duress';

export type Severity = 'high' | 'medium' | 'low';

export const FLAG_SEVERITY: Record<FlagKind, Severity> = {
  cash_short: 'high',
  void_after_print: 'high',
  duress: 'high',
  cash_over: 'medium',
  refund_late: 'medium',
  discount_over_limit: 'medium',
  price_cut: 'medium',
  count_loss: 'medium',
  failed_codes: 'medium',
  write_off: 'low',
  not_restocked: 'low',
  void: 'low',
  no_sale: 'low',
  reprint: 'low',
};

export const FLAG_KINDS = Object.keys(FLAG_SEVERITY) as FlagKind[];

export interface Flag {
  kind: FlagKind;
  /** Id of the record behind the flag (shift, sale, refund, cash movement, count, stock movement, alert). */
  refId: number;
  at: string;
  severity: Severity;
  userName: string | null;
  approverName: string | null;
  /** Money involved, when there is any (negative = missing). */
  amountFils: number | null;
  receiptNo: number | null;
  /** Short facts for the description: percent, days, attempts, item name… */
  detail: Record<string, string | number>;
  review: { by: string; at: string; note: string } | null;
}

export interface ShiftCheck {
  shiftId: number;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  closedBy: string;
  expectedFils: number;
  countedFils: number;
  differenceFils: number;
  note: string;
}

export interface CountCheck {
  countId: number;
  closedAt: string;
  scope: 'full' | 'category';
  categoryName: string;
  linesCounted: number;
  missingUnits: number;
  missingFils: number;
  extraUnits: number;
  extraFils: number;
}

export interface StaffCheck {
  userId: number;
  name: string;
  salesCount: number;
  netFils: number;
  voids: number;
  refundsCount: number;
  refundsFils: number;
  discountFils: number;
  noSales: number;
  /** Sum of cash differences on shifts they closed. */
  cashDifferenceFils: number;
}

export interface ChecksReport {
  range: DateRange;
  toleranceFils: number;
  summary: {
    shiftsClosed: number;
    shiftsOff: number;
    cashDifferenceFils: number;
    /** Stock that went missing (counts, write-offs, returns not put back), at cost. */
    stockLossFils: number;
    toReview: number;
    high: number;
  };
  flags: Flag[];
  shifts: ShiftCheck[];
  counts: CountCheck[];
  writeOffs: { reason: 'damaged' | 'lost' | 'adjust'; units: number; valueFils: number }[];
  notRestocked: { units: number; valueFils: number };
  staff: StaffCheck[];
}
