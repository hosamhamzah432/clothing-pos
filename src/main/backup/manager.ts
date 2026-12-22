import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/db.ts';
import { MIGRATIONS } from '../db/migrations.ts';
import { audit, type Actor } from '../services/audit.ts';
import { AppError, invalid } from '../services/errors.ts';
import { getInternal, getSettings, setInternal } from '../services/settings.ts';
import {
  BACKUP_EXT,
  BackupError,
  backupFileName,
  buildBackup,
  deriveKey,
  listBackups,
  newBackupKey,
  openBackup,
  pruneBackups,
  readManifest,
  snapshotDatabase,
  verifyWritten,
  writeAtomic,
  type BackupContents,
  type BackupEntry,
  type BackupKey,
  type BackupManifest,
  type BackupReason,
} from './backup.ts';
import type { BackupInfo, BackupSource, BackupStatus } from '../../shared/backup.ts';

/** What the computer provides: folders, and the step that swaps the database and restarts. */
export interface BackupHost {
  /** Folder with assets/ (the logo). */
  dataDir: string;
  /** This computer's backups. */
  backupsDir: string;
  tmpDir: string;
  appVersion: string;
  /** Other shops' backup folders, which this shop must never use as its drive. */
  otherBackupsDirs?: string[];
  /** Opens a database file read-only and reports whether it is sound and its schema version. */
  inspectDatabase(file: string): { ok: boolean; schema: number; hasSettings: boolean; otherStore?: boolean };
  /** Replaces the live database (and logo) with these and restarts the app. */
  restore(dbFile: string, logo: { name: string; data: Buffer } | null): Promise<void>;
}

interface Config {
  externalDir: string | null;
  keepLocal: number;
  keepExternal: number;
  key: BackupKey | null;
}

interface State {
  lastLocal?: { at: string; name: string; reason: BackupReason };
  localProblem?: { at: string; message: string };
  lastExternal?: { at: string; name: string };
  externalProblem?: { at: string; kind: 'not_connected' | 'failed'; message: string };
}

const DEFAULT_CONFIG: Config = { externalDir: null, keepLocal: 30, keepExternal: 60, key: null };
/** An automatic backup is due once the last one is this old. */
const AUTO_EVERY_MS = 20 * 60 * 60 * 1000;
const LOGO_RE = /^logo\.(png|jpe?g|svg|webp)$/i;

/** Same folder, however it's spelled (Windows ignores case; links and junctions resolved). */
function sameFolder(a: string, b: string): boolean {
  const real = (p: string) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return path.resolve(p);
    }
  };
  const x = real(a);
  const y = real(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

export class BackupManager {
  /** A file chosen with the Open dialog, waiting to be checked or restored. */
  private picked: string | null = null;
  private running = false;
  private readonly db: Db;
  private readonly host: BackupHost;
  private readonly now: () => number;

  constructor(db: Db, host: BackupHost, now: () => number) {
    this.db = db;
    this.host = host;
    this.now = now;
  }

  private config(): Config {
    return { ...DEFAULT_CONFIG, ...(getInternal<Partial<Config>>(this.db, 'backup') ?? {}) };
  }

  /** This install's id, written into every backup so tidying a shared folder leaves others' files alone. */
  private install(): string {
    let id = getInternal<string>(this.db, 'backup_install');
    if (!id) {
      id = crypto.randomBytes(8).toString('hex');
      setInternal(this.db, 'backup_install', id);
    }
    return id;
  }

  private state(): State {
    return getInternal<State>(this.db, 'backup_state') ?? {};
  }

  private saveState(patch: Partial<State>): void {
    setInternal(this.db, 'backup_state', { ...this.state(), ...patch });
  }

  externalConnected(dir: string | null): boolean {
    if (!dir) return false;
    try {
      return fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  }

  private info(e: BackupEntry, where: BackupInfo['where']): BackupInfo {
    const k = this.config().key;
    return {
      name: e.name,
      where,
      createdAt: e.manifest.createdAt,
      reason: e.manifest.reason,
      store: e.manifest.store,
      size: e.size,
      encrypted: e.manifest.encrypted,
      needsPassword: e.manifest.encrypted && e.manifest.keyId !== k?.keyId,
      tooNew: e.manifest.schema > MIGRATIONS.length,
    };
  }

  status(): BackupStatus {
    const c = this.config();
    const st = this.state();
    const connected = this.externalConnected(c.externalDir);
    return {
      localDir: this.host.backupsDir,
      externalDir: c.externalDir,
      externalConnected: connected,
      keepLocal: c.keepLocal,
      keepExternal: c.keepExternal,
      protected: c.key !== null,
      lastLocal: st.lastLocal ?? null,
      lastExternal: st.lastExternal ?? null,
      externalProblem: st.externalProblem ?? null,
      localProblem: st.localProblem ?? null,
      local: listBackups(this.host.backupsDir).map((e) => this.info(e, 'local')),
      external: connected && c.externalDir ? listBackups(c.externalDir).map((e) => this.info(e, 'external')) : [],
    };
  }

  /** Makes a backup on this computer and copies it to the drive when one is set and plugged in. */
  run(reason: BackupReason, actor?: Actor): { local: BackupInfo | null; external: 'copied' | 'not_set' | 'not_connected' | 'failed' } {
    if (this.running) throw new AppError('conflict', 'A backup is already being made.');
    this.running = true;
    try {
      const c = this.config();
      const install = this.install();
      const settings = getSettings(this.db);
      const created = new Date(this.now());
      const at = created.toISOString();
      const schema = this.db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
      const { bytes } = buildBackup({
        db: snapshotDatabase(this.db, this.host.tmpDir),
        logo: this.readLogo(),
        app: this.host.appVersion,
        schema,
        store: settings.store.name || settings.store.nameAr || '',
        reason,
        createdAt: at,
        key: c.key,
        install,
      });
      let name = backupFileName(settings.store.name || 'Backup', created, reason);
      // Two backups in the same second (a quick double press) get distinct names.
      const taken = (n: string) => fs.existsSync(path.join(this.host.backupsDir, n)) || (!!c.externalDir && fs.existsSync(path.join(c.externalDir, n)));
      for (let n = 2; taken(name); n++) name = backupFileName(settings.store.name || 'Backup', created, reason).replace(BACKUP_EXT, `-${n}${BACKUP_EXT}`);

      // This computer and the drive are tried separately: one failing never stops the other.
      let local: BackupInfo | null = null;
      try {
        const file = path.join(this.host.backupsDir, name);
        writeAtomic(file, bytes);
        verifyWritten(file, bytes);
        pruneBackups(this.host.backupsDir, c.keepLocal, install, name);
        const st = this.state();
        delete st.localProblem;
        setInternal(this.db, 'backup_state', { ...st, lastLocal: { at, name, reason } });
        const entry = listBackups(this.host.backupsDir).find((e) => e.name === name);
        local = entry ? this.info(entry, 'local') : null;
      } catch (err) {
        this.saveState({ localProblem: { at, message: err instanceof Error ? err.message : String(err) } });
      }

      let external: 'copied' | 'not_set' | 'not_connected' | 'failed' = 'not_set';
      if (c.externalDir) {
        if (!this.externalConnected(c.externalDir)) {
          external = 'not_connected';
          this.saveState({ externalProblem: { at, kind: 'not_connected', message: '' } });
        } else {
          try {
            const file = path.join(c.externalDir, name);
            writeAtomic(file, bytes);
            // Read it all back: a backup on a failing stick is worse than none.
            verifyWritten(file, bytes);
            pruneBackups(c.externalDir, c.keepExternal, install, name);
            external = 'copied';
            const st = this.state();
            delete st.externalProblem;
            setInternal(this.db, 'backup_state', { ...st, lastExternal: { at, name } });
          } catch (err) {
            external = 'failed';
            this.saveState({ externalProblem: { at, kind: 'failed', message: err instanceof Error ? err.message : String(err) } });
          }
        }
      }
      if (actor) audit(this.db, actor, { action: 'backup.run', entity: 'backup', after: { name, reason, local: local !== null, external } });
      if (!local && external !== 'copied') throw new AppError('conflict', 'The backup couldn’t be saved on this computer or the drive.');
      return { local, external };
    } finally {
      this.running = false;
    }
  }

  /** Called on start, every hour and at shift close: backs up when the last automatic one is old enough. */
  autoIfDue(reason: BackupReason = 'auto'): boolean {
    const last = this.state().lastLocal?.at;
    // A last backup "in the future" means the clock was wrong then (or is now): treat it as due.
    const raw = last ? this.now() - Date.parse(last) : Infinity;
    const age = raw < 0 || Number.isNaN(raw) ? Infinity : raw;
    // Shift close always; closing the app only if nothing was saved in the last hour (restarts don't
    // crowd out the daily backups); otherwise once a day.
    const due = reason === 'shift_close' || (reason === 'quit' ? age >= 3600_000 : age >= AUTO_EVERY_MS);
    if (!due || this.running) return false;
    // Before setup there is nothing worth keeping.
    if (!this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n) return false;
    this.run(reason);
    return true;
  }

  configure(actor: Actor, input: { externalDir?: string | null; keepLocal?: number; keepExternal?: number }): BackupStatus {
    const c = this.config();
    const keep = (v: unknown, def: number) => {
      if (v === undefined) return def;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 3 || n > 365) throw invalid('Keep between 3 and 365 backups.');
      return n;
    };
    const next: Config = {
      ...c,
      externalDir: input.externalDir === undefined ? c.externalDir : input.externalDir ? path.resolve(input.externalDir) : null,
      keepLocal: keep(input.keepLocal, c.keepLocal),
      keepExternal: keep(input.keepExternal, c.keepExternal),
    };
    if (next.externalDir && (this.host.otherBackupsDirs ?? []).some((d) => sameFolder(next.externalDir!, d))) {
      throw new AppError('invalid_input', 'That folder holds the other shop’s backups. Choose a different folder or drive.');
    }
    if (next.externalDir && sameFolder(next.externalDir, this.host.backupsDir)) {
      throw invalid('Choose a folder on another drive, not the one on this computer.');
    }
    setInternal(this.db, 'backup', next);
    audit(this.db, actor, { action: 'backup.configure', entity: 'backup', before: { ...c, key: c.key ? 'set' : null }, after: { ...next, key: next.key ? 'set' : null } });
    if (next.externalDir !== c.externalDir) {
      const st = this.state();
      delete st.externalProblem;
      delete st.lastExternal;
      setInternal(this.db, 'backup_state', st);
    }
    return this.status();
  }

  /** Protects new backups with a password (or stops, with null). Older backups keep the password they had. */
  setPassword(actor: Actor, password: string | null): BackupStatus {
    if (password !== null) {
      if (typeof password !== 'string' || password.length < 8) throw invalid('Use at least 8 characters.');
      if (password.length > 200) throw invalid('That password is too long.');
    }
    const c = this.config();
    setInternal(this.db, 'backup', { ...c, key: password === null ? null : newBackupKey(password) });
    audit(this.db, actor, { action: 'backup.configure', entity: 'backup', after: { password: password === null ? 'removed' : 'set' } });
    return this.status();
  }

  private readLogo(): { name: string; data: Buffer } | null {
    const dir = path.join(this.host.dataDir, 'assets');
    if (!fs.existsSync(dir)) return null;
    const name = fs.readdirSync(dir).find((n) => LOGO_RE.test(n));
    return name ? { name, data: fs.readFileSync(path.join(dir, name)) } : null;
  }

  // ---- restore ------------------------------------------------------------

  /** Remembers a file chosen with the Open dialog (the screen never sends a path itself). */
  pick(file: string): BackupInfo {
    const m = readManifest(file);
    this.picked = file;
    const st = fs.statSync(file);
    return this.info({ name: path.basename(file), manifest: m, size: st.size, mtimeMs: st.mtimeMs }, 'picked');
  }

  private resolve(source: BackupSource): string {
    if (source.where === 'picked') {
      if (!this.picked) throw new AppError('not_found', 'Choose the backup file again.');
      return this.picked;
    }
    const name = String(source.name ?? '');
    if (path.basename(name) !== name || !name.endsWith(BACKUP_EXT)) throw invalid('Unknown backup.');
    const dir = source.where === 'external' ? this.config().externalDir : this.host.backupsDir;
    if (!dir) throw new AppError('not_found', 'No drive is set for backups.');
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) throw new AppError('not_found', 'That backup is no longer there.');
    return file;
  }

  private open(file: string, password: string | null): BackupContents {
    const stored = this.config().key;
    try {
      return openBackup(fs.readFileSync(file), (m: BackupManifest) => {
        if (stored && m.keyId === stored.keyId) return Buffer.from(stored.key, 'base64');
        return password && m.salt ? deriveKey(password, m.salt) : null;
      });
    } catch (err) {
      if (err instanceof BackupError) {
        const code = err.reason === 'password_needed' ? 'password_needed' : err.reason === 'wrong_password' ? 'wrong_password' : 'invalid_input';
        throw new AppError(code, err.message);
      }
      throw err;
    }
  }

  /** Opens and checks a backup fully (password, integrity, version) without changing anything. */
  check(source: BackupSource, password: string | null): { info: BackupInfo; dbFile: string; contents: BackupContents } {
    const file = this.resolve(source);
    const contents = this.open(file, password);
    if (contents.manifest.schema > MIGRATIONS.length) {
      throw new AppError('invalid_input', 'This backup was made by a newer version of the app. Update the app first.');
    }
    fs.mkdirSync(this.host.tmpDir, { recursive: true });
    const dbFile = path.join(this.host.tmpDir, `restore-${Date.now()}.db`);
    fs.writeFileSync(dbFile, contents.db);
    const inspected = this.host.inspectDatabase(dbFile);
    if (inspected.otherStore) {
      fs.rmSync(dbFile, { force: true });
      throw new AppError('invalid_input', 'This backup is from the other shop, so it can’t be restored here.');
    }
    if (!inspected.ok || !inspected.hasSettings) {
      fs.rmSync(dbFile, { force: true });
      throw new AppError('invalid_input', 'The data inside this backup is damaged, so it can’t be restored.');
    }
    // The database's own version decides, not only what the file says about itself.
    if (inspected.schema > MIGRATIONS.length) {
      fs.rmSync(dbFile, { force: true });
      throw new AppError('invalid_input', 'This backup was made by a newer version of the app. Update the app first.');
    }
    const st = fs.statSync(file);
    const entry = { name: path.basename(file), manifest: contents.manifest, size: st.size, mtimeMs: st.mtimeMs };
    return { info: this.info(entry, source.where), dbFile, contents };
  }

  /** Saves today's data first, then hands the checked backup to the computer to swap in and restart. */
  async restore(actor: Actor, source: BackupSource, password: string | null): Promise<BackupInfo> {
    const { info, dbFile, contents } = this.check(source, password);
    try {
      this.run('before_restore');
      audit(this.db, actor, { action: 'backup.restore', entity: 'backup', after: { name: info.name, createdAt: info.createdAt } });
      await this.host.restore(dbFile, contents.logo && LOGO_RE.test(contents.logo.name) ? contents.logo : null);
      return info;
    } finally {
      // Never leave an unlocked copy of the shop's data lying around (the host moves it in on success).
      fs.rmSync(dbFile, { force: true });
    }
  }
}
