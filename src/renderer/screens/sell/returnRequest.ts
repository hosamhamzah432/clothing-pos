// "Return items" from the Receipts screen: the till opens with that receipt in the return dialog.
let pending: number | null = null;

export const RETURN_EVENT = 'hfpos:return-request';

export function requestReturn(receiptNo: number): void {
  pending = receiptNo;
  window.dispatchEvent(new Event(RETURN_EVENT));
}

/** The receipt number waiting to be returned, once (then it's cleared). */
export function takeReturnRequest(): number | null {
  const n = pending;
  pending = null;
  return n;
}

/** Forgets a waiting return (switching shop: receipt numbers belong to one shop). */
export function clearReturnRequest(): void {
  pending = null;
}
