import { DatabaseSync } from 'node:sqlite';
import { wrapDb, type Db, type RawDatabase } from '../../src/main/db/db.ts';
import { migrate } from '../../src/main/db/migrations.ts';
import { Api, type Platform } from '../../src/main/api.ts';
import type { ActionKey } from '../../src/shared/permissions.ts';
import type { BackupHost } from '../../src/main/backup/manager.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Backup folders in a fresh temp folder; restores are recorded instead of restarting anything. */
export function tempBackupHost(): BackupHost & { restored: { dbFile: string; logo: { name: string; data: Buffer } | null }[]; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hfpos-'));
  fs.mkdirSync(path.join(root, 'data', 'assets'), { recursive: true });
  const restored: { dbFile: string; logo: { name: string; data: Buffer } | null }[] = [];
  return {
    root,
    restored,
    dataDir: path.join(root, 'data'),
    backupsDir: path.join(root, 'backups'),
    tmpDir: path.join(root, 'tmp'),
    appVersion: 'test',
    inspectDatabase(file) {
      const raw = new DatabaseSync(file, { readOnly: true });
      try {
        const ok = (raw.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check === 'ok';
        const schema = (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
        const hasSettings = !!raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
        return { ok, schema, hasSettings };
      } catch {
        return { ok: false, schema: 0, hasSettings: false };
      } finally {
        raw.close();
      }
    },
    async restore(dbFile, logo) {
      // Keep a copy as the computer would (the original temp file is removed afterwards).
      const kept = path.join(root, `restored-${restored.length + 1}.db`);
      fs.copyFileSync(dbFile, kept);
      restored.push({ dbFile: kept, logo });
    },
  };
}

export function memoryDb(): Db {
  const raw = new DatabaseSync(':memory:');
  const db = wrapDb(raw as unknown as RawDatabase);
  migrate(db);
  return db;
}

/** What the fake printer received, for tests to inspect. */
export const printed: { html: string; settings: unknown; opts: { openDrawer: boolean } }[] = [];
export const drawerPulses: number[] = [];
export const labelJobs: { html: string; opts: { printer?: string | null; pageMm?: { w: number; h: number } | null } }[] = [];
/** Files the fake Save dialog received. */
export const saved: { fileName: string; data: string | Uint8Array }[] = [];

export const fakePlatform: Platform = {
  version: 'test',
  backupHost: tempBackupHost(),
  chooseFolder: async () => null,
  chooseBackupFile: async () => null,
  readLogoDataUrl: () => null,
  chooseLogo: async () => 'data:image/png;base64,AAAA',
  removeLogo: () => {},
  printLabelsDirect: async (printer, labels, opts) => {
    labelJobs.push({ html: labels.map((l) => l.html).join(''), opts: { printer, direct: { labels: labels.length, ...opts } } as never });
  },
  printHtml: async (html, opts) => {
    labelJobs.push({ html, opts: opts ?? {} });
    return true;
  },
  printers: async () => [{ name: 'Receipt printer', isDefault: true }],
  printReceipt: async (html, settings, opts) => {
    printed.push({ html, settings, opts });
  },
  openDrawer: async () => {
    drawerPulses.push(Date.now());
  },
  savePdf: async () => '/tmp/receipt.pdf',
  saveReportPdf: async (html, fileName) => {
    saved.push({ fileName, data: html });
    return `/tmp/${fileName}`;
  },
  saveFile: async (data, fileName) => {
    saved.push({ fileName, data });
    return `/tmp/${fileName}`;
  },
};

export const SETUP = {
  storeName: 'Hosam Fashion',
  storeNameAr: 'حسام للأزياء',
  phone: '0790000000',
  language: 'en' as const,
  adminName: 'Hosam',
  adminCode: '1234',
};

/** A controllable clock that starts at the real time, so it agrees with times the database writes. */
export function clock(start = Date.now()) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** A set-up store with the API and a controllable clock. */
export async function setupStore() {
  const db = memoryDb();
  const c = clock();
  const api = new Api(db, fakePlatform, { now: c.now });
  const r = await api.call('setup.run', SETUP);
  if (!r.ok) throw new Error(r.error.message);
  return { db, api, clock: c };
}

export async function ok<T>(p: Promise<{ ok: true; data: T } | { ok: false; error: { code: string; message: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

/**
 * Before the stock room became the owner's alone, managers and reps had these levels. Tests about
 * approvals and cost prices inside the stock room give them back (signed in as the owner).
 */
export async function oldStockLevels(api: Api): Promise<void> {
  const call = async <M extends Parameters<Api['call']>[0]>(m: M, a: Parameters<Api['call']>[1]) => {
    const r = await api.call(m, a as never);
    if (!r.ok) throw new Error(r.error.message);
    return r.data as never;
  };
  const roles = (await call('roles.list', {})) as { id: number; key: string | null }[];
  const manager = roles.find((r) => r.key === 'manager')!.id;
  const rep = roles.find((r) => r.key === 'sales_rep')!.id;
  const levels: [number, ActionKey, 'allowed' | 'approval'][] = [
    [manager, 'inventory.view', 'allowed'], [manager, 'category.manage', 'allowed'], [manager, 'product.create', 'allowed'],
    [manager, 'product.edit', 'allowed'], [manager, 'product.edit_price', 'allowed'], [manager, 'product.edit_cost', 'approval'],
    [manager, 'product.delete', 'approval'], [manager, 'stock.receive', 'allowed'], [manager, 'stock.adjust', 'approval'],
    [manager, 'stock.count_start', 'allowed'], [manager, 'stock.count_apply', 'approval'], [manager, 'inventory.export', 'allowed'],
    [manager, 'inventory.import', 'approval'],
    [rep, 'inventory.view', 'allowed'], [rep, 'product.create', 'approval'], [rep, 'stock.receive', 'approval'],
  ];
  for (const [roleId, action, level] of levels) await call('roles.setLevel', { roleId, action, level });
}
