// Backups: what the Settings screen shows and sends.

export type BackupReasonKey = 'auto' | 'manual' | 'shift_close' | 'before_restore' | 'quit';

export interface BackupInfo {
  name: string;
  where: 'local' | 'external' | 'picked';
  createdAt: string;
  reason: BackupReasonKey;
  store: string;
  size: number;
  encrypted: boolean;
  /** Protected with a password this computer doesn't have (made elsewhere, or before the password changed). */
  needsPassword: boolean;
  /** Made by a newer version of the app: can't be restored until the app is updated. */
  tooNew: boolean;
}

export interface BackupStatus {
  localDir: string;
  externalDir: string | null;
  externalConnected: boolean;
  keepLocal: number;
  keepExternal: number;
  protected: boolean;
  lastLocal: { at: string; name: string; reason: BackupReasonKey } | null;
  lastExternal: { at: string; name: string } | null;
  externalProblem: { at: string; kind: 'not_connected' | 'failed'; message: string } | null;
  /** Saving on this computer failed last time (Documents blocked or full). */
  localProblem: { at: string; message: string } | null;
  local: BackupInfo[];
  external: BackupInfo[];
}

/** Which backup: one from a list (by file name), or the file just chosen with the Open dialog. */
export type BackupSource = { where: 'local' | 'external'; name: string } | { where: 'picked'; name?: undefined };

/** Days after which the screen reminds you to back up to the drive. */
export const EXTERNAL_REMINDER_DAYS = 7;
