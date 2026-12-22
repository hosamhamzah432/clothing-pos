import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wrapDb, type RawDatabase } from './db/db.ts';
import { migrate } from './db/migrations.ts';
import { Api, type Platform } from './api.ts';
import type { BackupHost } from './backup/manager.ts';
import { RemoteServer } from './remote/server.ts';
import { claimStore } from './services/stores.ts';
import { STORES, isStoreId, type StoreId } from '../shared/stores.ts';
import type { ApiMethod } from '../shared/api.ts';
import { listPrinters, openCashDrawer, printLabelsDirect, printReceipt, saveReceiptPdf, saveReportPdf } from './printing/printer.ts';

const LOGO_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

function dataDir(store: StoreId): string {
  const dir = path.join(app.getPath('userData'), STORES[store].folder);
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  return dir;
}

function findLogo(dir: string): string | null {
  for (const ext of Object.keys(LOGO_TYPES)) {
    const p = path.join(dir, 'assets', `logo${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function backupHost(store: StoreId, dir: string, close: () => void): BackupHost {
  return {
    dataDir: dir,
    // In Documents, where the owner can find them (and copy them by hand if they like). Each shop has its own folder.
    backupsDir: path.join(app.getPath('documents'), STORES[store].backups),
    otherBackupsDirs: Object.values(STORES).filter((x) => x.id !== store).map((x) => path.join(app.getPath('documents'), x.backups)),
    tmpDir: path.join(app.getPath('userData'), 'tmp'),
    appVersion: app.getVersion(),
    inspectDatabase(file) {
      let raw: Database.Database | null = null;
      try {
        raw = new Database(file, { readonly: true, fileMustExist: true });
        const ok = raw.pragma('integrity_check', { simple: true }) === 'ok';
        const schema = Number(raw.pragma('user_version', { simple: true }));
        const hasSettings = !!raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
        // A backup from the other shop is never put in place of this one.
        if (hasSettings) {
          const mark = raw.prepare("SELECT value_json FROM settings WHERE key = '_store_kind'").get() as { value_json: string } | undefined;
          const owner = mark ? (JSON.parse(mark.value_json) as StoreId) : 'hosam';
          if (owner !== store) return { ok: false, schema, hasSettings, otherStore: true };
        }
        return { ok, schema, hasSettings };
      } catch {
        return { ok: false, schema: 0, hasSettings: false };
      } finally {
        raw?.close();
      }
    },
    async restore(dbFile, logo) {
      const live = path.join(dir, 'pos.db');
      const incoming = `${live}.restoring`;
      const aside = path.join(dir, `pos-before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
      // 1. Put the backup's database next to the live one first (same drive, synced), while the till still runs.
      fs.copyFileSync(dbFile, incoming);
      const fd = fs.openSync(incoming, 'r+');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      // 2. Only now close the live database, then swap by renames (instant, nothing half-copied).
      close();
      const moved: [string, string][] = [];
      try {
        for (const extra of ['', '-wal', '-shm']) {
          if (fs.existsSync(live + extra)) {
            // The journal files go with the old database, so nothing it had is lost.
            fs.renameSync(live + extra, aside + extra);
            moved.push([live + extra, aside + extra]);
          }
        }
        fs.renameSync(incoming, live);
        for (const ext of Object.keys(LOGO_TYPES)) fs.rmSync(path.join(dir, 'assets', `logo${ext}`), { force: true });
        if (logo) fs.writeFileSync(path.join(dir, 'assets', logo.name), logo.data);
      } catch (err) {
        // Put everything back as it was: the shop keeps its current data.
        for (const [from, to] of moved.reverse()) {
          try {
            if (!fs.existsSync(from)) fs.renameSync(to, from);
          } catch {
            /* the start-up check below recovers it */
          }
        }
        fs.rmSync(incoming, { force: true });
        dialog.showErrorBox('The backup could not be restored', `Nothing was changed. ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        // The database is closed either way, so start again cleanly.
        app.relaunch();
        app.exit(0);
      }
    },
  };
}

function createPlatform(store: StoreId, dir: string, close: () => void): Platform {
  const removeLogo = () => {
    for (const ext of Object.keys(LOGO_TYPES)) fs.rmSync(path.join(dir, 'assets', `logo${ext}`), { force: true });
  };
  const readLogoDataUrl = () => {
    const p = findLogo(dir);
    if (!p) return null;
    const mime = LOGO_TYPES[path.extname(p).toLowerCase()];
    return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
  };
  return {
    version: app.getVersion(),
    backupHost: backupHost(store, dir, close),
    installBrandLogo() {
      // The black-and-white Assaf Sport logo, for receipts and labels.
      const source = path.join(__dirname, '../renderer/assaf-logo-print.png');
      if (store !== 'assaf' || !fs.existsSync(source)) return;
      removeLogo();
      fs.copyFileSync(source, path.join(dir, 'assets', 'logo.png'));
    },
    async chooseFolder() {
      const options = { title: 'Choose the backup drive or folder', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] };
      const r = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    async chooseBackupFile() {
      const options = { title: 'Choose a backup', properties: ['openFile'] as 'openFile'[], filters: [{ name: 'Clothing POS backup', extensions: ['hfbackup'] }] };
      const r = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    readLogoDataUrl,
    removeLogo,
    printers: () => listPrinters(mainWindow),
    printReceipt: (html, settings, opts) => printReceipt(html, settings, opts),
    openDrawer: (settings) => openCashDrawer(settings),
    savePdf: (html, paper, fileName) => saveReceiptPdf(mainWindow, html, paper, fileName),
    saveReportPdf: (html, fileName) => saveReportPdf(mainWindow, html, fileName),
    async saveFile(data, fileName, filter) {
      const options = { defaultPath: fileName, filters: [filter] };
      const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return null;
      fs.writeFileSync(result.filePath, data);
      return result.filePath;
    },
    printLabelsDirect: (printer, labels, opts) => printLabelsDirect(printer, labels, opts),
    async printHtml(html, opts = {}) {
      const file = path.join(os.tmpdir(), `clothing-pos-print-${process.pid}-${Date.now()}.html`);
      fs.writeFileSync(file, html, 'utf8');
      // Shown off-screen rather than hidden: some Windows setups never open the print window for a hidden page.
      const win = new BrowserWindow({ show: false, x: -10000, y: -10000, width: 800, height: 600, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
      try {
        await win.loadFile(file);
        const printer = opts.printer ?? null;
        const page = opts.pageMm ? { width: Math.round(opts.pageMm.w * 1000), height: Math.round(opts.pageMm.h * 1000) } : ('A4' as const);
        if (!printer) win.showInactive();
        return await new Promise<boolean>((resolve) => {
          win.webContents.print(
            printer
              ? { silent: true, deviceName: printer, printBackground: true, margins: { marginType: 'none' }, pageSize: page }
              : { silent: false, printBackground: true, ...(opts.pageMm ? { margins: { marginType: 'none' as const }, pageSize: page } : {}) },
            (success) => resolve(success),
          );
        });
      } finally {
        win.destroy();
        fs.rmSync(file, { force: true });
      }
    },
    async chooseLogo() {
      const result = await dialog.showOpenDialog(mainWindow!, {
        title: 'Choose your logo',
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return readLogoDataUrl();
      const source = result.filePaths[0];
      const ext = path.extname(source).toLowerCase();
      if (!LOGO_TYPES[ext]) throw new Error('Unsupported image type');
      if (fs.statSync(source).size > MAX_LOGO_BYTES) {
        await dialog.showMessageBox(mainWindow!, { type: 'warning', message: 'The logo must be smaller than 2 MB.' });
        return readLogoDataUrl();
      }
      removeLogo();
      fs.copyFileSync(source, path.join(dir, 'assets', `logo${ext}`));
      return readLogoDataUrl();
    },
  };
}

/**
 * If a restore was interrupted between moving the old database aside and putting the new one in place,
 * the newest set-aside database is put back rather than starting an empty shop.
 */
function recoverInterruptedRestore(dir: string) {
  const live = path.join(dir, 'pos.db');
  if (fs.existsSync(live)) return;
  if (fs.existsSync(`${live}.restoring`)) {
    fs.renameSync(`${live}.restoring`, live);
    return;
  }
  const aside = fs.readdirSync(dir).filter((n) => /^pos-before-restore-.*\.db$/.test(n)).sort().pop();
  if (!aside) return;
  for (const extra of ['', '-wal', '-shm']) {
    if (fs.existsSync(path.join(dir, aside + extra))) fs.renameSync(path.join(dir, aside + extra), live + extra);
  }
}

function openDatabase(dir: string) {
  recoverInterruptedRestore(dir);
  const raw = new Database(path.join(dir, 'pos.db'));
  raw.pragma('journal_mode = WAL');
  raw.pragma('synchronous = FULL');
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  const db = wrapDb(raw as unknown as RawDatabase);
  migrate(db);
  return { raw, db };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#F3F5F8',
    title: 'Clothing POS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  // Links never open inside the till window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
}

interface Shop {
  id: StoreId;
  api: Api;
  remote: RemoteServer;
  close(): void;
}

/** Opens one shop: its own database, phone access and backups. The two never share anything. */
/** Every open shop, so a restore (which restarts the app) can close them all first. */
const openShops = new Map<StoreId, Shop>();

function closeAllShops(): void {
  for (const s of openShops.values()) {
    void s.remote.stop();
    s.close();
  }
}

function openShop(id: StoreId): Shop {
  const dir = dataDir(id);
  const opened = openDatabase(dir);
  try {
    claimStore(opened.db, id);
  } catch (err) {
    opened.raw.close();
    throw err;
  }
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      // Fold the journal into the database file before closing.
      opened.raw.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* closing anyway */
    }
    try {
      opened.raw.close();
    } catch {
      /* already closed */
    }
  };
  // A restore restarts the app, so every shop is closed properly first, not just this one.
  const platform = createPlatform(id, dir, () => {
    for (const other of openShops.values()) if (other.id !== id) other.api.autoBackup('quit');
    closeAllShops();
    close();
  });
  // Phones: each paired phone gets its own sign-in (a separate API instance on the same data), read-only.
  const remote = new RemoteServer({
    db: opened.db,
    staticDir: path.join(__dirname, '../renderer'),
    makeApi: () => new Api(opened.db, platform, { device: 'remote' }),
  });
  const api = new Api(opened.db, { ...platform, remote });
  void remote.apply();
  return { id, api, remote, close };
}

app.whenReady().then(() => {
  const shops = openShops;
  const shop = (id: StoreId): Shop => {
    let s = shops.get(id);
    if (!s) {
      s = openShop(id);
      shops.set(id, s);
    }
    return s;
  };
  try {
    shop('hosam');
  } catch (err) {
    dialog.showErrorBox('Clothing POS could not open its data', String(err instanceof Error ? err.message : err));
    app.quit();
    return;
  }
  // Assaf Sport is opened too once it has been set up, so its phones and backups keep working.
  // A problem with its data never stops Hosam Fashion from opening.
  if (fs.existsSync(path.join(app.getPath('userData'), STORES.assaf.folder, 'pos.db'))) {
    try {
      shop('assaf');
    } catch (err) {
      dialog.showErrorBox('Assaf Sport could not open its data', String(err instanceof Error ? err.message : err));
    }
  }
  // The shop the till window is showing. It always starts on Hosam Fashion's sign-in.
  let active: StoreId = 'hosam';

  // Automatic backups for each shop: shortly after start (so opening stays quick), then checked every hour.
  setTimeout(() => shops.forEach((s) => s.api.autoBackup()), 30_000);
  setInterval(() => shops.forEach((s) => s.api.autoBackup()), 60 * 60_000);

  ipcMain.handle('api', (event, method: ApiMethod, args: unknown) => {
    if (event.sender !== mainWindow?.webContents) {
      return { ok: false, error: { code: 'denied', message: 'Unknown window.' } };
    }
    return shop(active).api.call(method, args as never);
  });

  // Switching shop: whoever was signed in to the shop being left is signed out first.
  ipcMain.handle('store', async (event, to: unknown) => {
    if (event.sender !== mainWindow?.webContents) return { ok: false, error: { code: 'denied', message: 'Unknown window.' } };
    if (!isStoreId(to)) return { ok: false, error: { code: 'invalid_input', message: 'Unknown shop.' } };
    try {
      const next = shop(to);
      if (to !== active) {
        // Route to the new shop straight away, and make sure nobody stays signed in to the one being left.
        const left = shop(active);
        active = to;
        left.api.signOut();
      }
      mainWindow?.setTitle(`${STORES[to].nameEn} — Clothing POS`);
      return { ok: true, data: next.api.status() };
    } catch (err) {
      return { ok: false, error: { code: 'conflict', message: err instanceof Error ? err.message : String(err) } };
    }
  });

  createWindow();
  mainWindow?.setTitle(`${STORES.hosam.nameEn} — Clothing POS`);

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('before-quit', () => {
    for (const s of shops.values()) s.api.autoBackup('quit');
    closeAllShops();
  });
});

app.on('window-all-closed', () => app.quit());
