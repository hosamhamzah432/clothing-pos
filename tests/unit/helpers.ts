import { DatabaseSync } from 'node:sqlite';
import { wrapDb, type Db, type RawDatabase } from '../../src/main/db/db.ts';
import { migrate } from '../../src/main/db/migrations.ts';
import { Api, type Platform } from '../../src/main/api.ts';

export function memoryDb(): Db {
  const raw = new DatabaseSync(':memory:');
  const db = wrapDb(raw as unknown as RawDatabase);
  migrate(db);
  return db;
}

/** What the fake printer received, for tests to inspect. */
export const printed: { html: string; settings: unknown; opts: { openDrawer: boolean } }[] = [];
export const drawerPulses: number[] = [];
/** Files the fake Save dialog received. */
export const saved: { fileName: string; data: string | Uint8Array }[] = [];

export const fakePlatform: Platform = {
  version: 'test',
  readLogoDataUrl: () => null,
  chooseLogo: async () => 'data:image/png;base64,AAAA',
  removeLogo: () => {},
  printHtml: async () => true,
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
