// Backup files: a consistent copy of the database plus the logo, in one file, optionally encrypted.
//
// Layout:  "HFPOSBK1" | u32 manifest length | manifest JSON (never secret) | payload
// Payload: a zip (stored entries) with pos.db and the logo; when protected, AES-256-GCM of that zip
//          followed by the 16-byte tag. The manifest says how to open it and lets lists show dates
//          without reading or decrypting the whole file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/db.ts';
import { zipStore } from '../export/xlsx.ts';

export const BACKUP_EXT = '.hfbackup';
const MAGIC = Buffer.from('HFPOSBK1', 'ascii');
const MAX_MANIFEST = 64 * 1024;

export type BackupReason = 'auto' | 'manual' | 'shift_close' | 'before_restore' | 'quit';

export interface BackupManifest {
  format: 1;
  app: string;
  /** Database schema version (PRAGMA user_version). */
  schema: number;
  createdAt: string;
  reason: BackupReason;
  store: string;
  /** Size of the unencrypted payload. */
  bytes: number;
  sha256: string;
  encrypted: boolean;
  salt?: string;
  iv?: string;
  /** Identifies the password's key, so the same computer can open its own backups without asking. */
  keyId?: string;
  /** Which shop install made it: tidying a shared folder only ever removes this install's own backups. */
  install?: string;
}

export interface BackupKey {
  salt: string;
  key: string;
  keyId: string;
}

export interface BackupContents {
  manifest: BackupManifest;
  db: Buffer;
  logo: { name: string; data: Buffer } | null;
}

// ---- keys -----------------------------------------------------------------

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function deriveKey(password: string, saltB64: string): Buffer {
  return crypto.scryptSync(password.normalize('NFC'), Buffer.from(saltB64, 'base64'), 32, SCRYPT);
}

export function keyIdOf(key: Buffer): string {
  return crypto.createHash('sha256').update('hfpos-backup-key').update(key).digest('hex').slice(0, 16);
}

export function newBackupKey(password: string): BackupKey {
  const salt = crypto.randomBytes(16).toString('base64');
  const key = deriveKey(password, salt);
  return { salt, key: key.toString('base64'), keyId: keyIdOf(key) };
}

// ---- making a backup --------------------------------------------------------

/** What the encryption also vouches for: the manifest fields a person relies on when choosing a backup. */
function aadOf(m: BackupManifest): Buffer {
  return Buffer.from(JSON.stringify([m.sha256, m.createdAt, m.store, m.schema, m.reason, m.app]), 'utf8');
}

/** A consistent copy of the live database, taken with VACUUM INTO (safe while the app is running). */
export function snapshotDatabase(db: Db, tmpDir: string): Buffer {
  fs.mkdirSync(tmpDir, { recursive: true });
  const file = path.join(tmpDir, `snapshot-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`);
  try {
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    return fs.readFileSync(file);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export function buildBackup(input: {
  db: Buffer;
  logo: { name: string; data: Buffer } | null;
  app: string;
  schema: number;
  store: string;
  reason: BackupReason;
  createdAt: string;
  key: BackupKey | null;
  install?: string;
}): { bytes: Buffer; manifest: BackupManifest } {
  const files = [{ name: 'pos.db', data: new Uint8Array(input.db) }];
  if (input.logo) files.push({ name: `assets/${input.logo.name}`, data: new Uint8Array(input.logo.data) });
  const zip = Buffer.from(zipStore(files));
  const manifest: BackupManifest = {
    format: 1,
    app: input.app,
    schema: input.schema,
    createdAt: input.createdAt,
    reason: input.reason,
    store: input.store,
    bytes: zip.length,
    sha256: crypto.createHash('sha256').update(zip).digest('hex'),
    encrypted: false,
    ...(input.install ? { install: input.install } : {}),
  };
  let payload = zip;
  if (input.key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(input.key.key, 'base64'), iv);
    Object.assign(manifest, { encrypted: true, salt: input.key.salt, iv: iv.toString('base64'), keyId: input.key.keyId });
    // The manifest is authenticated too, so its date or store name can't be edited unnoticed.
    cipher.setAAD(aadOf(manifest));
    payload = Buffer.concat([cipher.update(zip), cipher.final(), cipher.getAuthTag()]);
  }
  const head = Buffer.from(JSON.stringify(manifest), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  return { bytes: Buffer.concat([MAGIC, len, head, payload]), manifest };
}

/** Writes next to the final name first, so a pulled-out drive never leaves half a backup under a real name. */
export function writeAtomic(file: string, bytes: Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.partial`;
  const fd = fs.openSync(tmp, 'w');
  try {
    // A single write may write less than asked (USB sticks, network folders): keep going until all is down.
    for (let off = 0; off < bytes.length; ) off += fs.writeSync(fd, bytes, off, bytes.length - off);
    fs.fsyncSync(fd);
  } catch (err) {
    fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  fs.closeSync(fd);
  fs.renameSync(tmp, file);
}

/** Reads a written file back in full and compares it, so a failing drive can't pass for a good copy. */
export function verifyWritten(file: string, bytes: Uint8Array): void {
  const back = fs.readFileSync(file);
  const want = crypto.createHash('sha256').update(bytes).digest('hex');
  if (back.length !== bytes.length || crypto.createHash('sha256').update(back).digest('hex') !== want) {
    throw new Error('The copy on the drive doesn’t match what was written.');
  }
}

export function backupFileName(store: string, createdAt: Date, reason: BackupReason): string {
  const safe = store.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'Backup';
  const p = (n: number) => String(n).padStart(2, '0');
  const d = createdAt;
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${safe}-${stamp}-${reason.replace('_', '-')}${BACKUP_EXT}`;
}

// ---- reading ----------------------------------------------------------------

export class BackupError extends Error {
  readonly reason: 'not_backup' | 'damaged' | 'password_needed' | 'wrong_password' | 'too_new';
  constructor(reason: BackupError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

function parseManifest(head: Buffer): BackupManifest {
  let m: BackupManifest;
  try {
    m = JSON.parse(head.toString('utf8')) as BackupManifest;
  } catch {
    throw new BackupError('damaged', 'This backup file is damaged.');
  }
  if (m?.format !== 1 || typeof m.createdAt !== 'string' || typeof m.sha256 !== 'string') throw new BackupError('not_backup', 'This isn’t a backup made by this app.');
  return m;
}

/** Reads only the start of the file, so long lists of backups stay quick. */
export function readManifest(file: string): BackupManifest {
  const fd = fs.openSync(file, 'r');
  try {
    const start = Buffer.alloc(12);
    if (fs.readSync(fd, start, 0, 12, 0) < 12 || !start.subarray(0, 8).equals(MAGIC)) throw new BackupError('not_backup', 'This isn’t a backup made by this app.');
    const len = start.readUInt32LE(8);
    if (len <= 0 || len > MAX_MANIFEST) throw new BackupError('damaged', 'This backup file is damaged.');
    const head = Buffer.alloc(len);
    if (fs.readSync(fd, head, 0, len, 12) < len) throw new BackupError('damaged', 'This backup file is damaged.');
    return parseManifest(head);
  } finally {
    fs.closeSync(fd);
  }
}

function unzipStored(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let p = 0;
  while (p + 30 <= zip.length && zip.readUInt32LE(p) === 0x04034b50) {
    const method = zip.readUInt16LE(p + 8);
    const size = zip.readUInt32LE(p + 18);
    const nameLen = zip.readUInt16LE(p + 26);
    const extra = zip.readUInt16LE(p + 28);
    const name = zip.subarray(p + 30, p + 30 + nameLen).toString('utf8');
    const start = p + 30 + nameLen + extra;
    if (method !== 0 || start + size > zip.length) throw new BackupError('damaged', 'This backup file is damaged.');
    out.set(name, zip.subarray(start, start + size));
    p = start + size;
  }
  return out;
}

/**
 * Opens a backup. `keyFor` returns the key to use: the stored one when the backup was made with it,
 * otherwise one derived from a password the person typed (or null when they haven't yet).
 */
export function openBackup(bytes: Buffer, keyFor: (m: BackupManifest) => Buffer | null): BackupContents {
  if (bytes.length < 12 || !bytes.subarray(0, 8).equals(MAGIC)) throw new BackupError('not_backup', 'This isn’t a backup made by this app.');
  const len = bytes.readUInt32LE(8);
  if (len <= 0 || len > MAX_MANIFEST || 12 + len > bytes.length) throw new BackupError('damaged', 'This backup file is damaged.');
  const manifest = parseManifest(bytes.subarray(12, 12 + len));
  let zip = bytes.subarray(12 + len);
  if (manifest.encrypted) {
    const key = keyFor(manifest);
    if (!key) throw new BackupError('password_needed', 'This backup is protected with a password.');
    if (manifest.keyId && keyIdOf(key) !== manifest.keyId) throw new BackupError('wrong_password', 'That password doesn’t open this backup.');
    if (zip.length < 16 || !manifest.iv) throw new BackupError('damaged', 'This backup file is damaged.');
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(manifest.iv, 'base64'));
      decipher.setAAD(aadOf(manifest));
      decipher.setAuthTag(zip.subarray(zip.length - 16));
      zip = Buffer.concat([decipher.update(zip.subarray(0, zip.length - 16)), decipher.final()]);
    } catch {
      throw new BackupError('damaged', 'This backup file is damaged or was changed.');
    }
  }
  if (crypto.createHash('sha256').update(zip).digest('hex') !== manifest.sha256) throw new BackupError('damaged', 'This backup file is damaged.');
  const files = unzipStored(Buffer.from(zip));
  const db = files.get('pos.db');
  if (!db) throw new BackupError('damaged', 'This backup file is damaged.');
  const logoEntry = [...files.entries()].find(([n]) => n.startsWith('assets/logo'));
  return { manifest, db, logo: logoEntry ? { name: path.basename(logoEntry[0]), data: logoEntry[1] } : null };
}

// ---- folders ----------------------------------------------------------------

export interface BackupEntry {
  name: string;
  manifest: BackupManifest;
  size: number;
  mtimeMs: number;
}

/** Backups in a folder, newest first. Files that aren't backups (or are damaged) are skipped. */
export function listBackups(dir: string): BackupEntry[] {
  if (!dir) return [];
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    // Missing, unplugged or blocked: nothing to list (the status says why elsewhere).
    return [];
  }
  const out: BackupEntry[] = [];
  for (const name of names) {
    if (!name.endsWith(BACKUP_EXT)) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      out.push({ name, manifest: readManifest(file), size: st.size, mtimeMs: st.mtimeMs });
    } catch {
      /* not one of ours */
    }
  }
  return out.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt) || b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
}

/**
 * Keeps this install's newest `keep` backups. Backups made by another shop or another copy of the app,
 * and anything without our install id (kept by hand, older formats), are never touched. Ranked by when
 * the file was written, not the date inside it, so a computer clock that was once wrong can't make new
 * backups look old; the file just written (`protect`) is always kept.
 */
export function pruneBackups(dir: string, keep: number, install: string, protect?: string): number {
  const ours = listBackups(dir)
    .filter((b) => b.manifest.install === install)
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  const keepN = Math.max(1, keep);
  const protectedHere = protect !== undefined && ours.some((b) => b.name === protect);
  const others = ours.filter((b) => b.name !== protect);
  let removed = 0;
  for (const b of others.slice(Math.max(0, protectedHere ? keepN - 1 : keepN))) {
    try {
      fs.rmSync(path.join(dir, b.name));
      removed += 1;
    } catch {
      /* in use or read-only: leave it */
    }
  }
  let leftovers: string[] = [];
  try {
    leftovers = fs.readdirSync(dir);
  } catch {
    /* nothing to tidy */
  }
  for (const name of leftovers) {
    // Leftovers from an interrupted backup; only old ones, so another computer's backup in progress is safe.
    if (!name.endsWith(`${BACKUP_EXT}.partial`)) continue;
    const file = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > 86_400_000) fs.rmSync(file, { force: true });
    } catch {
      /* gone already */
    }
  }
  return removed;
}
