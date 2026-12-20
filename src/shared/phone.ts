// The phone view: what the till sends to a paired phone.

export interface PhoneToday {
  /** Already reduced in privacy view (and under duress). */
  scaled: boolean;
  netFils: number;
  salesCount: number;
  itemsSold: number;
  avgSaleFils: number;
  refundsFils: number;
  /** Net sales yesterday up to the same time of day, for comparison. */
  yesterdaySoFarFils: number;
  byMethod: { method: string; amountFils: number }[];
  shift: { open: boolean; openedAt: string | null; openedBy: string | null; expectedCashFils: number | null };
  /** Latest sales today (empty in privacy view). */
  recent: { receiptNo: number; at: string; totalFils: number; items: number; rep: string; status: 'completed' | 'voided' }[];
}

export interface RemoteDevice {
  id: number;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  lastUser: string | null;
  revoked: boolean;
}

export interface RemoteStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  /** Addresses the phone can use (Tailscale first). */
  addresses: string[];
  /** The till's Tailscale address, for using a phone outside the shop; null when Tailscale isn't on. */
  tailscale: string | null;
  fingerprint: string | null;
  /** Why it isn't running: the port is taken, or it failed to start. */
  error: 'port_in_use' | 'start_failed' | null;
  devices: RemoteDevice[];
}

export interface PairingInfo {
  url: string;
  /** QR code modules (true = dark). */
  qr: boolean[][];
  expiresAt: string;
  /** True when the link uses Tailscale, so the phone also works outside the shop. */
  anywhere: boolean;
}

/** Methods a phone may call; everything else is refused before it reaches the till's code. */
export const PHONE_METHODS = [
  'app.status',
  'auth.phoneLogin',
  'phone.people',
  'auth.logout',
  'session.touch',
  'phone.today',
  'report.access',
  'report.sales',
  'report.stock',
  'checks.report',
  'inv.stock',
  'inv.categories',
] as const;
export type PhoneMethod = (typeof PHONE_METHODS)[number];
