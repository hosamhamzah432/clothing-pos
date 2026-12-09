import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fakePlatform, memoryDb, ok, SETUP, tempBackupHost } from './helpers.ts';
import { Api } from '../../src/main/api.ts';
import { buildBackup, listBackups, readManifest } from '../../src/main/backup/backup.ts';
import { MIGRATIONS } from '../../src/main/db/migrations.ts';

/** A shop on its own "computer": its own database, folders and clock. */
async function shop(opts: { folder?: string | null; file?: string | null } = {}) {
  const host = tempBackupHost();
  let clock = Date.parse('2026-12-09T08:00:00Z');
  const platform = { ...fakePlatform, backupHost: host, chooseFolder: async () => opts.folder ?? null, chooseBackupFile: async () => opts.file ?? null };
  const db = memoryDb();
  const api = new Api(db, platform, { now: () => clock });
  await ok(api.call('setup.run', SETUP));
  await ok(api.call('auth.login', { code: '1234' }));
  const cats = await ok(api.call('inv.saveCategory', { id: null, parentId: null, nameEn: 'Shirts', nameAr: 'قمصان', iconKey: 'shirt', color: '#23408E', sortOrder: 0 }));
  await ok(api.call('inv.saveProduct', { id: null, product: { categoryId: cats[0].id, nameEn: 'Oxford shirt', nameAr: 'قميص', type: '', brand: '', supplierId: null, notes: '',
    variants: [{ id: null, size: 'M', color: 'Blue', barcode: '1000000000009', costFils: 7000, priceFils: 16000, reorderLevel: 0, openingQty: 4 }] } }));
  fs.writeFileSync(path.join(host.dataDir, 'assets', 'logo.png'), Buffer.from('PNGDATA'));
  return { api, db, host, platform, cat: cats[0].id, tick: (ms: number) => (clock += ms) };
}

const products = (file: string) => {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    return (raw.prepare('SELECT name_en FROM products').all() as { name_en: string }[]).map((r) => r.name_en);
  } finally {
    raw.close();
  }
};

test('a backup holds the whole database and the logo, and restores after a safety copy', async () => {
  const { api, host, cat } = await shop();
  const r = await ok(api.call('backup.run', {}));
  assert.equal(r.external, 'not_set');
  assert.match(r.local!.name, /^Hosam-Fashion-2026-12-09-\d{6}-manual\.hfbackup$/);
  const status = await ok(api.call('backup.status', undefined));
  assert.equal(status.local.length, 1);
  assert.equal(status.lastLocal!.reason, 'manual');

  // Change something after the backup, then go back to it.
  await ok(api.call('inv.saveProduct', { id: null, product: { categoryId: cat, nameEn: 'Linen trousers', nameAr: 'بنطال', type: '', brand: '', supplierId: null, notes: '',
    variants: [{ id: null, size: '32', color: 'Sand', barcode: '1000000000016', costFils: 9000, priceFils: 22000, reorderLevel: 0, openingQty: 2 }] } }));
  await ok(api.call('backup.check', { source: { where: 'local', name: r.local!.name } }));
  await ok(api.call('backup.restore', { source: { where: 'local', name: r.local!.name } }));
  assert.equal(host.restored.length, 1);
  assert.deepEqual(products(host.restored[0].dbFile), ['Oxford shirt']);
  assert.equal(host.restored[0].logo!.name, 'logo.png');
  assert.equal(host.restored[0].logo!.data.toString(), 'PNGDATA');
  const after = listBackups(host.backupsDir);
  assert.equal(after[0].manifest.reason, 'before_restore', 'today’s data was saved first');
});

test('password-protected backups: unreadable without it, open on the same computer, need it elsewhere', async () => {
  const a = await shop();
  await ok(a.api.call('backup.setPassword', { password: 'olive tree 42' }));
  const short = await a.api.call('backup.setPassword', { password: 'short' });
  assert.equal(!short.ok && short.error.code, 'invalid_input');
  const r = await ok(a.api.call('backup.run', {}));
  const file = path.join(a.host.backupsDir, r.local!.name);
  const bytes = fs.readFileSync(file);
  assert.ok(!bytes.includes(Buffer.from('Oxford shirt')), 'nothing readable inside');
  assert.ok(!bytes.includes(Buffer.from('SQLite format')), 'not even the database header');
  assert.equal(r.local!.encrypted, true);
  assert.equal(r.local!.needsPassword, false);
  await ok(a.api.call('backup.check', { source: { where: 'local', name: r.local!.name } }));

  // Another computer (or after reinstalling): the password is needed.
  const b = await shop({ file });
  const picked = await ok(b.api.call('backup.pickFile', {}));
  assert.equal(picked!.needsPassword, true);
  const none = await b.api.call('backup.check', { source: { where: 'picked' } });
  assert.equal(!none.ok && none.error.code, 'password_needed');
  const wrong = await b.api.call('backup.check', { source: { where: 'picked' }, password: 'olive tree 43' });
  assert.equal(!wrong.ok && wrong.error.code, 'wrong_password');
  await ok(b.api.call('backup.restore', { source: { where: 'picked' }, password: 'olive tree 42' }));
  assert.deepEqual(products(b.host.restored[0].dbFile), ['Oxford shirt']);
});

test('damaged or edited backups are refused, and so are ones from a newer version', async () => {
  const a = await shop();
  const r = await ok(a.api.call('backup.run', {}));
  const file = path.join(a.host.backupsDir, r.local!.name);
  const bytes = fs.readFileSync(file);
  bytes[bytes.length - 100] ^= 0xff;
  fs.writeFileSync(file, bytes);
  const bad = await a.api.call('backup.check', { source: { where: 'local', name: r.local!.name } });
  assert.equal(!bad.ok && bad.error.code, 'invalid_input');

  // Encrypted: changing the date shown in the list is detected too.
  await ok(a.api.call('backup.setPassword', { password: 'olive tree 42' }));
  const e = await ok(a.api.call('backup.run', {}));
  const efile = path.join(a.host.backupsDir, e.local!.name);
  const text = fs.readFileSync(efile).toString('latin1').replace(/"createdAt":"2026/, '"createdAt":"2025');
  fs.writeFileSync(efile, Buffer.from(text, 'latin1'));
  assert.equal(readManifest(efile).createdAt.slice(0, 4), '2025');
  const edited = await a.api.call('backup.check', { source: { where: 'local', name: e.local!.name } });
  assert.equal(!edited.ok && edited.error.code, 'invalid_input');

  const future = buildBackup({ db: Buffer.from('x'), logo: null, app: '9', schema: MIGRATIONS.length + 1, store: 'X', reason: 'manual', createdAt: new Date().toISOString(), key: null });
  fs.writeFileSync(path.join(a.host.backupsDir, 'future.hfbackup'), future.bytes);
  const tooNew = await a.api.call('backup.check', { source: { where: 'local', name: 'future.hfbackup' } });
  assert.equal(!tooNew.ok && tooNew.error.code, 'invalid_input');
  assert.match(!tooNew.ok ? tooNew.error.message : '', /newer version/);

  const sneaky = await a.api.call('backup.check', { source: { where: 'local', name: '../data/pos.hfbackup' } });
  assert.equal(!sneaky.ok && sneaky.error.code, 'invalid_input', 'only files in the backup folders');
});

test('the drive: copies when plugged in, says so when not, and keeps only the newest', async () => {
  const drive = fs.mkdtempSync(path.join(fs.realpathSync(tempBackupHost().root), 'usb-'));
  const a = await shop({ folder: drive });
  await ok(a.api.call('backup.chooseFolder', {}));
  const typed = await a.api.call('backup.configure', { externalDir: '/etc' as unknown as null });
  assert.equal(!typed.ok && typed.error.code, 'invalid_input', 'folders only come from the picker');
  await ok(a.api.call('backup.configure', { keepExternal: 3 }));
  for (let i = 0; i < 4; i++) {
    a.tick(1000);
    assert.equal((await ok(a.api.call('backup.run', {}))).external, 'copied');
  }
  assert.equal(listBackups(drive).length, 3);
  const st = await ok(a.api.call('backup.status', undefined));
  assert.equal(st.externalConnected, true);
  assert.equal(st.external.length, 3);
  assert.ok(st.lastExternal);

  fs.rmSync(drive, { recursive: true });
  a.tick(1000);
  assert.equal((await ok(a.api.call('backup.run', {}))).external, 'not_connected');
  const unplugged = await ok(a.api.call('backup.status', undefined));
  assert.equal(unplugged.externalConnected, false);
  assert.equal(unplugged.externalProblem!.kind, 'not_connected');
});

test('automatic backups: once a day, at shift close, never before setup', async () => {
  const a = await shop();
  assert.equal(a.api.autoBackup(), true, 'the first start backs up');
  assert.equal(a.api.autoBackup(), false, 'not again an hour later');
  a.tick(21 * 3600_000);
  assert.equal(a.api.autoBackup(), true);
  await ok(a.api.call('auth.login', { code: '1234' }));
  await ok(a.api.call('shift.open', { openingCashFils: 0 }));
  await ok(a.api.call('shift.close', { countedCashFils: 0, note: '' }));
  assert.equal(listBackups(a.host.backupsDir)[0].manifest.reason, 'shift_close');

  const fresh = new Api(memoryDb(), { ...fakePlatform, backupHost: tempBackupHost() });
  assert.equal(fresh.autoBackup(), false);
});

test('who may back up and restore', async () => {
  const a = await shop();
  const roles = await ok(a.api.call('roles.list', {}));
  await ok(a.api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(a.api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  await ok(a.api.call('special.save', { kind: 'duress', code: '9111', enabled: true }));
  const r = await ok(a.api.call('backup.run', {}));

  await ok(a.api.call('auth.login', { code: '7777' }));
  await ok(a.api.call('backup.run', {}));
  const mgrRestore = await a.api.call('backup.restore', { source: { where: 'local', name: r.local!.name } });
  assert.ok(!mgrRestore.ok, 'restoring is the owner’s decision');

  await ok(a.api.call('auth.login', { code: '5555' }));
  const rep = await a.api.call('backup.status', undefined);
  assert.equal(!rep.ok && rep.error.code, 'denied');

  await ok(a.api.call('auth.login', { code: '9111' }));
  const duress = await a.api.call('backup.run', {});
  assert.ok(!duress.ok, 'nothing can be taken away under duress');
  assert.equal(a.host.restored.length, 0);
});

test('a clock that was once wrong can’t make new backups delete themselves or stop automatic ones', async () => {
  const a = await shop();
  await ok(a.api.call('backup.configure', { keepLocal: 3 }));
  a.tick(4 * 365 * 86_400_000); // the PC thinks it's 2030
  for (let i = 0; i < 3; i++) {
    a.tick(1000);
    await ok(a.api.call('auth.login', { code: '1234' }));
    await ok(a.api.call('backup.run', {}));
  }
  a.tick(-4 * 365 * 86_400_000 - 5000); // the time is corrected
  assert.equal(a.api.autoBackup(), true, 'a last backup "in the future" doesn’t stop automatic ones');
  await ok(a.api.call('auth.login', { code: '1234' }));
  const r = await ok(a.api.call('backup.run', {}));
  assert.ok(r.local, 'the new backup is kept');
  assert.ok(fs.existsSync(path.join(a.host.backupsDir, r.local!.name)));
  assert.equal(listBackups(a.host.backupsDir).length, 3);
});

test('tidying a shared folder never removes another shop’s backups or files kept by hand', async () => {
  const drive = fs.mkdtempSync(path.join(fs.realpathSync(tempBackupHost().root), 'usb-'));
  const a = await shop({ folder: drive });
  const b = await shop({ folder: drive });
  for (const s of [a, b]) {
    await ok(s.api.call('backup.chooseFolder', {}));
    await ok(s.api.call('backup.configure', { keepExternal: 3 }));
  }
  fs.writeFileSync(path.join(drive, 'year-end-2025.hfbackup'), buildBackup({ db: Buffer.from('x'), logo: null, app: '1', schema: 1, store: 'Kept', reason: 'manual', createdAt: '2025-12-31T20:00:00Z', key: null }).bytes);
  for (let i = 0; i < 4; i++) {
    a.tick(1000);
    b.tick(1000);
    await ok(a.api.call('backup.run', {}));
    await ok(b.api.call('backup.run', {}));
  }
  const left = listBackups(drive);
  assert.equal(left.length, 7, '3 of each shop and the one kept by hand');
  assert.ok(left.some((x) => x.name === 'year-end-2025.hfbackup'));
});

test('if this computer can’t save, the drive still gets the backup', async () => {
  const drive = fs.mkdtempSync(path.join(fs.realpathSync(tempBackupHost().root), 'usb-'));
  const a = await shop({ folder: drive });
  await ok(a.api.call('backup.chooseFolder', {}));
  fs.writeFileSync(a.host.backupsDir, 'not a folder'); // Documents blocked
  const r = await ok(a.api.call('backup.run', {}));
  assert.equal(r.local, null);
  assert.equal(r.external, 'copied');
  const st = await ok(a.api.call('backup.status', undefined));
  assert.ok(st.localProblem);
  assert.equal(listBackups(drive).length, 1);

  const same = await shop({ folder: a.host.backupsDir.toUpperCase() === a.host.backupsDir ? a.host.backupsDir : a.host.backupsDir });
  fs.mkdirSync(same.host.backupsDir, { recursive: true });
  const p2 = { ...same.platform, chooseFolder: async () => same.host.backupsDir + path.sep };
  const api2 = new Api(same.db, p2);
  await ok(api2.call('auth.login', { code: '1234' }));
  const r2 = await api2.call('backup.chooseFolder', {});
  assert.equal(!r2.ok && r2.error.code, 'invalid_input', 'the drive can’t be the same folder');
});
