import type { ExpenseMethod } from './reports.ts';

export interface PayrollEntry {
  id: number;
  userId: number;
  name: string;
  /** The month the pay is for, YYYY-MM. */
  period: string;
  amountFils: number;
  method: ExpenseMethod;
  note: string;
  paidOn: string;
  createdAt: string;
}

export interface PayrollInput {
  userId: number;
  period: string;
  amountFils: number;
  method: ExpenseMethod;
  paidOn: string;
  note: string;
}
