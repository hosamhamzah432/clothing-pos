import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupStore, ok, memoryDb, fakePlatform } from './helpers.ts';
import { Api } from '../../src/main/api.ts';
import { displayAmount } from '../../src/main/services/access.ts';

async function withStaff() {
  const s = await setupStore();
  await ok(s.api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(s.api.call('roles.list', {}));
  const rep = roles.find((r) => r.key === 'sales_rep')!;
  const manager = roles.find((r) => r.key === 'manager')!;
  await ok(s.api.call('users.create', { name: 'Omar', roleId: rep.id, language: 'ar', commissionBp: 200, code: '5555' }));
  await ok(s.api.call('users.create', { name: 'Lina', roleId: manager.id, language: 'en', commissionBp: 0, code: '7777' }));
  await ok(s.api.call('auth.logout', undefined));
  return { ...s, rep, manager };
}

test('first run needs setup, then the admin can sign in', async () => {
  const api = new Api(memoryDb(), fakePlatform);
  const before = await ok(api.call('app.status', undefined));
  assert.equal(before.setupNeeded, true);
  const login = await api.call('auth.login', { username: 'hosam', code: '1234' });
  assert.equal(login.ok, false);

  const { api: ready } = await setupStore();
  const status = await ok(ready.call('auth.login', { username: 'hosam', code: '1234' }));
  assert.equal(status.setupNeeded, false);
  assert.equal(status.session?.userName, 'Hosam');
  assert.equal(status.session?.isAdmin, true);
  assert.equal(status.session?.mode, 'normal');
  assert.equal(status.settings.store.name, 'Hosam Fashion');
});

test('setup cannot run twice', async () => {
  const { api } = await setupStore();
  const r = await api.call('setup.run', {
    storeName: 'X', storeNameAr: '', phone: '', language: 'en', adminName: 'Y', adminCode: '9999',
  });
  assert.equal(r.ok, false);
});

test('PINs must be 4–8 digits; usernames must be unique; PINs may repeat', async () => {
  const { api } = await withStaff();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  const rep = roles.find((r) => r.key === 'sales_rep')!;
  const short = await api.call('users.create', { name: 'A', roleId: rep.id, language: 'en', commissionBp: 0, code: '12' });
  assert.equal(!short.ok && short.error.code, 'invalid_input');
  // The same PIN as someone else is fine: the username tells people apart, and nobody learns anyone's PIN.
  const samePin = await ok(api.call('users.create', { name: 'B', roleId: rep.id, language: 'en', commissionBp: 0, code: '5555' }));
  assert.equal(samePin.find((u) => u.name === 'B')?.username, 'b');
  const taken = await api.call('users.create', { name: 'Other', username: 'Omar', roleId: rep.id, language: 'en', commissionBp: 0, code: '1111' });
  assert.equal(!taken.ok && taken.error.code, 'code_taken');
  // A second person with the same name gets a numbered username.
  const twins = await ok(api.call('users.create', { name: 'Omar', roleId: rep.id, language: 'en', commissionBp: 0, code: '2222' }));
  assert.deepEqual(twins.filter((u) => u.name === 'Omar').map((u) => u.username).sort(), ['omar', 'omar2']);
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  const clash = await api.call('users.create', { name: 'X', username: 'hae004', roleId: rep.id, language: 'en', commissionBp: 0, code: '3333' });
  assert.equal(!clash.ok && clash.error.code, 'code_taken', 'nobody can take the summary account’s name');
});

test('sign-in needs the right username and PIN; approvals are a username and PIN too', async () => {
  const { api } = await withStaff();
  const wrongUser = await api.call('auth.login', { username: 'lina', code: '5555' });
  assert.equal(!wrongUser.ok && wrongUser.error.code, 'invalid_code', 'Omar’s PIN doesn’t open Lina’s account');
  const unknown = await api.call('auth.login', { username: 'ghost', code: '5555' });
  assert.equal(!unknown.ok && unknown.error.code, 'invalid_code');
  const s = await ok(api.call('auth.login', { username: '  OMAR ', code: '5555' }));
  assert.equal(s.session?.userName, 'Omar', 'usernames ignore case and spaces around them');
  const pinOnly = await api.call('shift.list', { approvalCode: '1234' });
  assert.equal(!pinOnly.ok && pinOnly.error.code, 'approval_invalid', 'a PIN alone no longer approves');
  const wrongPin = await api.call('shift.list', { approvalCode: 'hosam:9999' });
  assert.equal(!wrongPin.ok && wrongPin.error.code, 'approval_invalid');
  await ok(api.call('shift.list', { approvalCode: 'Hosam:1234' }));
});

test('a sales rep needs an admin code for restricted actions', async () => {
  const { api } = await withStaff();
  const s = await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  assert.equal(s.session?.userName, 'Omar');

  const levels = await ok(api.call('access.levels', { actions: ['sale.create', 'refund.create', 'user.manage', 'report.view_sales_totals'] }));
  assert.deepEqual(levels, {
    'sale.create': 'allowed',
    'refund.create': 'approval',
    'user.manage': 'denied',
    'report.view_sales_totals': 'approval',
  });

  const denied = await api.call('users.list', {});
  assert.equal(!denied.ok && denied.error.code, 'denied');
});

test('approval codes must belong to someone allowed to do the action', async () => {
  const { api, db } = await withStaff();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  const rep = roles.find((r) => r.key === 'sales_rep')!;
  // Make store-info edits need approval for reps, then try approving with another rep's code.
  await ok(api.call('roles.setLevel', { roleId: rep.id, action: 'settings.store', level: 'approval' }));
  await ok(api.call('users.create', { name: 'Sami', roleId: rep.id, language: 'en', commissionBp: 0, code: '4444' }));
  await ok(api.call('auth.logout', undefined));

  await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
  const store = (await ok(api.call('app.status', undefined))).settings.store;
  const needs = await api.call('settings.update', { key: 'store', value: { ...store, phone: '0791111111' } });
  assert.equal(!needs.ok && needs.error.code, 'approval_required');
  const byRep = await api.call('settings.update', { key: 'store', value: { ...store, phone: '0791111111' }, approvalCode: 'sami:4444' });
  assert.equal(!byRep.ok && byRep.error.code, 'approval_invalid');
  const byAdmin = await ok(api.call('settings.update', { key: 'store', value: { ...store, phone: '0791111111' }, approvalCode: 'hosam:1234' }));
  assert.equal(byAdmin.store.phone, '0791111111');

  const row = db.get<{ user_id: number; approver_id: number }>(
    "SELECT user_id, approver_id FROM audit_log WHERE action_key = 'settings.store' ORDER BY id DESC LIMIT 1",
  );
  const omar = db.get<{ id: number }>("SELECT id FROM users WHERE name = 'Omar'")!;
  const hosam = db.get<{ id: number }>("SELECT id FROM users WHERE name = 'Hosam'")!;
  assert.deepEqual({ ...row }, { user_id: omar.id, approver_id: hosam.id });
});

test('five wrong codes lock the keypad, and the lock grows', async () => {
  const { api, clock, db } = await setupStore();
  for (let i = 0; i < 4; i++) {
    const r = await api.call('auth.login', { username: 'hosam', code: '0000' });
    assert.equal(!r.ok && r.error.code, 'invalid_code');
  }
  const fifth = await api.call('auth.login', { username: 'hosam', code: '0000' });
  assert.equal(!fifth.ok && fifth.error.code, 'locked');
  assert.equal(!fifth.ok && fifth.error.retryAfterMs, 30_000);

  const whileLocked = await api.call('auth.login', { username: 'hosam', code: '1234' });
  assert.equal(!whileLocked.ok && whileLocked.error.code, 'locked');

  clock.advance(30_001);
  const sixth = await api.call('auth.login', { username: 'hosam', code: '0000' });
  assert.equal(!sixth.ok && sixth.error.retryAfterMs, 60_000);
  clock.advance(60_001);
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));

  const alerts = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM alerts WHERE kind = 'failed_codes'")!.n;
  assert.equal(alerts, 2);
});

test('a correct code does not reset the wrong-code count', async () => {
  const { api } = await withStaff();
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 2; i++) await api.call('auth.login', { username: 'hosam', code: '0000' });
    await ok(api.call('auth.login', { username: 'omar', code: '5555' }));
    await ok(api.call('auth.logout', undefined));
  }
  const fifth = await api.call('auth.login', { username: 'hosam', code: '0000' });
  assert.equal(!fifth.ok && fifth.error.code, 'locked');
});

test('wrong codes older than the window stop counting', async () => {
  const { api, clock } = await setupStore();
  for (let i = 0; i < 4; i++) await api.call('auth.login', { username: 'hosam', code: '0000' });
  clock.advance(15 * 60_000 + 1);
  const r = await api.call('auth.login', { username: 'hosam', code: '0000' });
  assert.equal(!r.ok && r.error.code, 'invalid_code');
});

test('someone who can manage staff only with approval can still see the roles', async () => {
  const { api } = await withStaff();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  const manager = roles.find((r) => r.key === 'manager')!;
  await ok(api.call('roles.setLevel', { roleId: manager.id, action: 'user.manage', level: 'approval' }));
  await ok(api.call('auth.logout', undefined));

  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  assert.equal((await ok(api.call('roles.list', {}))).length, 3);
  const list = await api.call('users.list', {});
  assert.equal(!list.ok && list.error.code, 'approval_required');
  assert.equal((await ok(api.call('users.list', { approvalCode: 'hosam:1234' }))).length, 3);
});

test('the summary account sees only reduced sales and expenses, and leaves no trace', async () => {
  const { api, db } = await setupStore();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const before = await ok(api.call('summary.status', {}));
  assert.deepEqual(before, { username: 'hae004', set: false, enabled: false });
  const short = await api.call('summary.save', { password: 'short' });
  assert.equal(!short.ok && short.error.code, 'invalid_input');
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  // The password is stored hashed, never as typed.
  assert.ok(!JSON.stringify(db.all('SELECT * FROM settings')).includes('summary-pass-1'));
  await ok(api.call('auth.logout', undefined));
  const auditBefore = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log')!.n;

  const wrong = await api.call('auth.login', { username: 'hae004', code: 'not-the-password' });
  assert.equal(!wrong.ok && wrong.error.code, 'invalid_code');
  const s = await ok(api.call('auth.login', { username: 'HAE004', code: 'summary-pass-1' }));
  assert.equal(s.session?.mode, 'privacy');
  assert.equal(s.privacyPct, 30);
  assert.equal(displayAmount(s.session!, 100_000, 30), 30_000);

  const levels = await ok(api.call('access.levels', { actions: ['report.view_sales_totals', 'report.export', 'sale.create', 'inventory.view', 'payroll.manage'] }));
  assert.ok(Object.values(levels).every((l) => l === 'denied'), 'nothing else in the app');
  for (const [method, args] of [
    ['report.sales', { range: { from: '2026-01-01', to: '2026-01-31' } }],
    ['inv.stock', {}],
    ['inv.findBarcode', { barcode: '123' }],
    ['inv.categories', {}],
    ['expense.list', { from: '2026-01-01', to: '2026-01-31' }],
    ['payroll.list', {}],
    ['checks.report', { range: { from: '2026-01-01', to: '2026-01-31' } }],
    ['summary.status', { approvalCode: 'hosam:1234' }],
  ] as const) {
    const r = await api.call(method as 'inv.stock', args as never);
    assert.equal(!r.ok && r.error.code, 'denied', `${method} is closed to the summary view`);
  }
  const view = await ok(api.call('summary.view', { range: { from: '2026-01-01', to: '2026-01-31' } }));
  assert.equal(view.netFils, 0);
  await ok(api.call('auth.logout', undefined));
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log')!.n, auditBefore + 1, 'only the wrong password is logged');
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action_key LIKE 'auth.login_privacy%'")!.n, 0);
});

test('normal sessions always see real figures', () => {
  const session = { mode: 'normal' } as Parameters<typeof displayAmount>[0];
  assert.equal(displayAmount(session, 123_456, 30), 123_456);
});

test('a switched-off summary account does not sign in, and only the owner manages it', async () => {
  const { api } = await withStaff();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  await ok(api.call('summary.save', { password: 'summary-pass-1' }));
  await ok(api.call('summary.save', { enabled: false }));
  await ok(api.call('auth.logout', undefined));
  const r = await api.call('auth.login', { username: 'hae004', code: 'summary-pass-1' });
  assert.equal(!r.ok && r.error.code, 'invalid_code');
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  const manager = await api.call('summary.status', { approvalCode: 'hosam:1234' });
  assert.equal(!manager.ok && manager.error.code, 'denied', 'not even with the owner’s approval');
});

test('the last active admin cannot be removed or demoted', async () => {
  const { api } = await withStaff();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const users = await ok(api.call('users.list', {}));
  const admin = users.find((u) => u.isAdmin)!;
  const r = await api.call('users.update', { ...admin, isActive: false });
  assert.equal(!r.ok && r.error.code, 'conflict');
  const roles = await ok(api.call('roles.list', {}));
  const rep = roles.find((x) => x.key === 'sales_rep')!;
  const demote = await api.call('users.update', { ...admin, roleId: rep.id, isActive: true });
  assert.equal(!demote.ok && demote.error.code, 'conflict');
});

test('the Admin role cannot be restricted; custom roles start with nothing', async () => {
  const { api } = await setupStore();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  const admin = roles.find((r) => r.isAdmin)!;
  const r = await api.call('roles.setLevel', { roleId: admin.id, action: 'sale.create', level: 'denied' });
  assert.equal(!r.ok && r.error.code, 'conflict');

  const after = await ok(api.call('roles.create', { nameEn: 'Cashier', nameAr: 'كاشير', copyFromRoleId: null }));
  const cashier = after.find((x) => x.nameEn === 'Cashier')!;
  assert.ok(Object.values(cashier.levels).every((l) => l === 'denied'));
  const copied = await ok(api.call('roles.create', { nameEn: 'Senior rep', nameAr: 'مندوب أول', copyFromRoleId: roles.find((x) => x.key === 'sales_rep')!.id }));
  assert.equal(copied.find((x) => x.nameEn === 'Senior rep')!.levels['sale.create'], 'allowed');
});

test('the till locks itself after the idle time', async () => {
  const { api, clock } = await setupStore();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  clock.advance(4 * 60_000);
  assert.ok((await ok(api.call('session.touch', undefined))).session);
  clock.advance(5 * 60_000 + 1);
  assert.equal((await ok(api.call('session.touch', undefined))).session, null);
});

test('an untouched till locks when the screen checks its status', async () => {
  const { api, clock } = await setupStore();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  clock.advance(4 * 60_000);
  assert.ok((await ok(api.call('app.status', undefined))).session);
  clock.advance(1 * 60_000 + 1);
  assert.equal((await ok(api.call('app.status', undefined))).session, null);
});

test('the activity log cannot be changed or deleted', async () => {
  const { db } = await setupStore();
  assert.throws(() => db.run('UPDATE audit_log SET action_key = ?', 'x'), /append-only/);
  assert.throws(() => db.run('DELETE FROM audit_log'), /append-only/);
});

test('codes are never stored or logged in readable form', async () => {
  const { db, api } = await withStaff();
  // The stored forms are random-looking text, so look for the code as a whole value, not as digits inside them.
  const plain = /(^|[^0-9a-zA-Z])(5555|1234|7777)([^0-9a-zA-Z]|$)/;
  for (const r of db.all<Record<string, unknown>>('SELECT * FROM users')) {
    assert.notEqual(r.code_lookup, '5555');
    assert.ok(!['5555', '1234', '7777'].includes(String(r.code_hash)));
    for (const [k, v] of Object.entries(r)) if (k !== 'code_lookup' && k !== 'code_hash') assert.ok(!plain.test(String(v)), `${k} holds a code`);
  }
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  for (const l of db.all<{ before_json: string | null; after_json: string | null }>('SELECT before_json, after_json FROM audit_log')) {
    assert.ok(!plain.test(`${l.before_json} ${l.after_json}`), 'the activity log holds a code');
  }
});

test('settings are validated', async () => {
  const { api } = await setupStore();
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const st = (await ok(api.call('app.status', undefined))).settings;
  const bad = await api.call('settings.update', { key: 'appearance', value: { themeId: 'selvedge', accent: 'red' } });
  assert.equal(!bad.ok && bad.error.code, 'invalid_input');
  const good = await ok(api.call('settings.update', { key: 'region', value: { ...st.region, language: 'ar', digits: 'arabic' } }));
  assert.equal(good.region.language, 'ar');
  const noName = await api.call('settings.update', { key: 'store', value: { ...st.store, name: '', nameAr: '' } });
  assert.equal(!noName.ok && noName.error.code, 'invalid_input');
});
