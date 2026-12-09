import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wrapDb, type RawDatabase } from './db/db.ts';
import { migrate } from './db/migrations.ts';
import { Api, type Platform } from './api.ts';
import type { BackupHost } from './backup/manager.ts';
import type { ApiMethod } from '../shared/api.ts';
import { listPrinters, openCashDrawer, printReceipt, saveReceiptPdf, saveReportPdf } from './printing/printer.ts';

const LOGO_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

function dataDir(): string {
  const dir = path.join(app.getPath('userData'), 'data');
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

function backupHost(dir: string, close: () => void): BackupHost {
  return {
    dataDir: dir,
    // In Documents, where the owner can find them (and copy them by hand if they like).
    backupsDir: path.join(app.getPath('documents'), 'Clothing POS Backups'),
    tmpDir: path.join(app.getPath('userData'), 'tmp'),
    appVersion: app.getVersion(),
    inspectDatabase(file) {
      let raw: Database.Database | null = null;
      try {
        raw = new Database(file, { readonly: true, fileMustExist: true });
        const ok = raw.pragma('integrity_check', { simple: true }) === 'ok';
        const schema = Number(raw.pragma('user_version', { simple: true }));
        const hasSettings = !!raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
        return { ok, schema, hasSettings };
      } catch {
        return { ok: false, schema: 0, hasSettings: false };
      } finally {
        raw?.close();
      }
    },
    async restore(dbFile, logo) {
      close();
      const live = path.join(dir, 'pos.db');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      // The data being replaced stays next to it, just in case.
      if (fs.existsSync(live)) fs.renameSync(live, path.join(dir, `pos-before-restore-${stamp}.db`));
      for (const extra of ['-wal', '-shm']) fs.rmSync(live + extra, { force: true });
      fs.copyFileSync(dbFile, live);
      fs.rmSync(dbFile, { force: true });
      for (const ext of Object.keys(LOGO_TYPES)) fs.rmSync(path.join(dir, 'assets', `logo${ext}`), { force: true });
      if (logo) fs.writeFileSync(path.join(dir, 'assets', logo.name), logo.data);
      app.relaunch();
      app.exit(0);
    },
  };
}

function createPlatform(dir: string, close: () => void): Platform {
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
    backupHost: backupHost(dir, close),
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
    async printHtml(html) {
      const file = path.join(os.tmpdir(), `clothing-pos-print-${process.pid}-${Date.now()}.html`);
      fs.writeFileSync(file, html, 'utf8');
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
      try {
        await win.loadFile(file);
        return await new Promise<boolean>((resolve) => {
          win.webContents.print({ silent: false, printBackground: true }, (success) => resolve(success));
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

function openDatabase(dir: string) {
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

app.whenReady().then(() => {
  const dir = dataDir();
  let opened: ReturnType<typeof openDatabase>;
  try {
    opened = openDatabase(dir);
  } catch (err) {
    dialog.showErrorBox('Clothing POS could not open its data', String(err instanceof Error ? err.message : err));
    app.quit();
    return;
  }
  const closeDb = () => {
    try {
      opened.raw.close();
    } catch {
      /* already closed */
    }
  };
  const api = new Api(opened.db, createPlatform(dir, closeDb));
  // Automatic backups: shortly after start (so opening stays quick), then checked every hour.
  setTimeout(() => api.autoBackup(), 30_000);
  setInterval(() => api.autoBackup(), 60 * 60_000);

  ipcMain.handle('api', (event, method: ApiMethod, args: unknown) => {
    if (event.sender !== mainWindow?.webContents) {
      return { ok: false, error: { code: 'denied', message: 'Unknown window.' } };
    }
    return api.call(method, args as never);
  });

  createWindow();

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('before-quit', () => {
    api.autoBackup('quit');
    closeDb();
  });
});

app.on('window-all-closed', () => app.quit());
