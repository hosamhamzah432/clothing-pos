import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fakePlatform, memoryDb, ok, SETUP } from './helpers.ts';
import { Api } from '../../src/main/api.ts';
import { RemoteServer } from '../../src/main/remote/server.ts';

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function request(port: number, method: string, p: string, opts: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const data = opts.body === undefined ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: p,
        rejectUnauthorized: false,
        headers: {
          ...(opts.cookie ? { Cookie: opts.cookie } : {}),
          ...(method === 'POST' ? { 'Content-Type': 'application/json', 'X-HFPOS': '1', Origin: `https://127.0.0.1:${port}` } : {}),
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
          ...opts.headers,
        },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function setup() {
  const db = memoryDb();
  let clock = Date.now();
  const now = () => clock;
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hfpos-phone-'));
  fs.mkdirSync(path.join(staticDir, 'assets'));
  fs.writeFileSync(path.join(staticDir, 'phone.html'), '<!doctype html><title>phone</title>');
  fs.writeFileSync(path.join(staticDir, 'index.html'), 'TILL');
  fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log(1)');
  const remote = new RemoteServer({ db, staticDir, now, addresses: () => ['127.0.0.1'], makeApi: () => new Api(db, fakePlatform, { now, device: 'remote' }) });
  const api = new Api(db, { ...fakePlatform, remote }, { now });
  await ok(api.call('setup.run', SETUP));
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
  await ok(api.call('users.create', { name: 'Lina', roleId: roles.find((r) => r.key === 'manager')!.id, language: 'en', commissionBp: 0, code: '7777' }));
  // The owner lets managers use phones; each person sets their own phone PIN at the till.
  await ok(api.call('roles.setLevel', { roleId: roles.find((r) => r.key === 'manager')!.id, action: 'remote.view', level: 'allowed' }));
  await ok(api.call('auth.login', { username: 'lina', code: '7777' }));
  await ok(api.call('remote.setMyPin', { pin: '777001' }));
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  await ok(api.call('remote.setMyPin', { pin: '246813' }));
  await ok(api.call('remote.configure', { enabled: true, port: 0 }));
  const port = remote.port;
  const call = async (cookie: string | undefined, method: string, args?: unknown) => JSON.parse((await request(port, 'POST', '/api', { cookie, body: { method, args } })).body);
  const pairPhone = async () => {
    const info = await ok(api.call('remote.pair', {}));
    const r = await request(port, 'GET', new URL(info.url).pathname);
    assert.equal(r.status, 303);
    const set = String(r.headers['set-cookie']);
    assert.match(set, /HttpOnly/);
    assert.match(set, /Secure/);
    assert.match(set, /SameSite=Strict/);
    return { cookie: set.split(';')[0], url: info.url };
  };
  /** Signs a phone in the way the page does: pick the name, type the PIN. */
  const signIn = async (cookie: string, name: string, pin: string) => {
    const people = await call(cookie, 'phone.people');
    const id = people.ok ? (people.data as { id: number; name: string }[]).find((p) => p.name === name)?.id ?? 999 : 999;
    return call(cookie, 'auth.phoneLogin', { userId: id, pin });
  };
  return { db, api, remote, port, call, pairPhone, signIn, tick: (ms: number) => (clock += ms) };
}

test('phone access: pairing, signing in, read-only methods, revoking', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const st = await ok(s.api.call('remote.status', undefined));
  assert.equal(st.running, true);
  assert.match(st.fingerprint ?? '', /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

  // The page itself is public; the data is not.
  const page = await request(s.port, 'GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /phone/);
  assert.match(String(page.headers['content-security-policy']), /default-src 'self'/);
  assert.equal((await request(s.port, 'GET', '/assets/app.js')).status, 200);
  assert.equal((await request(s.port, 'GET', '/assets/..%2Findex.html')).status, 404);
  assert.equal((await request(s.port, 'GET', '/index.html')).body.includes('TILL'), false, 'the till’s own page is never served');
  assert.equal((await s.call(undefined, 'app.status')).error.code, 'not_paired');

  const { cookie, url } = await s.pairPhone();
  assert.equal((await request(s.port, 'GET', new URL(url).pathname)).status, 410, 'each link pairs one phone');
  const expired = await ok(s.api.call('remote.pair', {}));
  s.tick(11 * 60_000);
  assert.equal((await request(s.port, 'GET', new URL(expired.url).pathname)).status, 410, 'links expire');
  await ok(s.api.call('auth.login', { username: 'hosam', code: '1234' })); // the till locked itself while we waited

  // Other sites can't call it.
  const csrf = await request(s.port, 'POST', '/api', { cookie, body: { method: 'app.status' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(csrf.status, 403);

  assert.equal((await s.call(cookie, 'phone.today')).error.code, 'not_signed_in');
  assert.equal((await s.call(cookie, 'session.touch')).error.code, 'not_signed_in', 'nothing keeps a sign-in alive but signing in');
  assert.equal((await s.call(cookie, 'auth.login', { username: 'hosam', code: '1234' })).error.code, 'denied', 'till codes are never typed on a phone');
  const people = (await s.call(cookie, 'phone.people')).data as { name: string }[];
  assert.deepEqual(people.map((p) => p.name), ['Hosam', 'Lina'], 'only people with phone access and a PIN are listed');
  assert.equal((await s.signIn(cookie, 'Hosam', '1234')).error.code, 'invalid_code', 'a till code is not a phone PIN');
  assert.equal((await s.signIn(cookie, 'Hosam', '777001')).error.code, 'invalid_code', 'someone else’s PIN doesn’t work');
  const owner = await s.signIn(cookie, 'Hosam', '246813');
  assert.equal(owner.ok, true, JSON.stringify(owner));
  const today = await s.call(cookie, 'phone.today');
  assert.equal(today.ok, true);
  assert.equal(today.data.salesCount, 0);
  for (const m of ['sale.complete', 'backup.run', 'users.create', 'remote.pair', 'settings.update']) {
    assert.equal((await s.call(cookie, m, {})).error.code, 'denied', `${m} is refused`);
  }
  // The till's own session is untouched by the phone signing in or out.
  await s.call(cookie, 'auth.logout');
  assert.ok((await ok(s.api.call('app.status', undefined))).session);

  const devices = (await ok(s.api.call('remote.status', undefined))).devices;
  assert.equal(devices[0].name, 'iPhone');
  await ok(s.api.call('remote.revoke', { id: devices[0].id }));
  assert.equal((await s.call(cookie, 'app.status')).error.code, 'not_paired');
});

test('a phone that keeps guessing PINs is removed, without affecting other phones', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const bad = await s.pairPhone();
  const good = await s.pairPhone();
  for (let i = 0; i < 10; i++) await s.signIn(bad.cookie, 'Hosam', String(100000 + i));
  assert.equal((await s.call(bad.cookie, 'app.status')).error.code, 'not_paired', 'the guessing phone is removed');
  assert.ok(s.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM alerts WHERE kind = 'failed_codes'")!.n >= 1);
  assert.equal((await s.signIn(good.cookie, 'Hosam', '246813')).ok, true, 'other phones carry on');
  const st = await ok(s.api.call('remote.status', undefined));
  assert.equal(st.running, true);
});

test('a burst of wrong PINs from several phones pauses phone sign-in for a while', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const phones = [await s.pairPhone(), await s.pairPhone(), await s.pairPhone()];
  for (let i = 0; i < 20; i++) await s.signIn(phones[i % 3].cookie, 'Hosam', String(300000 + i));
  const other = await s.pairPhone();
  assert.equal((await s.signIn(other.cookie, 'Hosam', '246813')).error.code, 'locked', 'even the right PIN waits');
  s.tick(16 * 60_000);
  assert.equal((await s.signIn(other.cookie, 'Hosam', '246813')).ok, true);
});

test('a phone sign-in ends when the person is switched off or moved to another role', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const { cookie } = await s.pairPhone();
  assert.equal((await s.signIn(cookie, 'Lina', '777001')).ok, true);
  assert.equal((await s.call(cookie, 'phone.today')).ok, true);
  const lina = (await ok(s.api.call('users.list', {}))).find((u) => u.name === 'Lina')!;
  await ok(s.api.call('users.update', { id: lina.id, name: lina.name, roleId: lina.roleId, language: 'en', commissionBp: 0, isActive: false }));
  assert.equal((await s.call(cookie, 'phone.today')).error.code, 'not_signed_in');
  assert.equal((await s.call(cookie, 'auth.phoneLogin', { userId: lina.id, pin: '777001' })).error.code, 'invalid_code');
});

test('changing a phone PIN signs out phones using the old one; a till code can’t become a phone PIN', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const { cookie } = await s.pairPhone();
  assert.equal((await s.signIn(cookie, 'Hosam', '246813')).ok, true);
  await ok(s.api.call('remote.setMyPin', { pin: '135791' }));
  assert.equal((await s.call(cookie, 'phone.today')).error.code, 'not_signed_in');
  assert.equal((await s.signIn(cookie, 'Hosam', '135791')).ok, true);
  // The reverse: a till code can't be changed to the same number as that person's phone PIN.
  const same = await s.api.call('users.changeCode', { id: 1, code: '135791' });
  assert.equal(!same.ok && same.error.code, 'code_taken');
});

test('phone PINs: 6–8 digits, not your own till code, only for people allowed phone access', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  assert.equal((await s.api.call('remote.setMyPin', { pin: '1234' })).ok, false, 'too short');
  // Two people may pick the same PIN: each PIN is only ever compared with its own person's.
  assert.ok((await s.api.call('remote.setMyPin', { pin: '777001' })).ok);
  await ok(s.api.call('auth.login', { username: 'omar', code: '5555' }));
  const rep = await s.api.call('remote.setMyPin', { pin: '555500' });
  assert.equal(!rep.ok && rep.error.code, 'denied');
});

test('QR links stop working when phone access is turned off, or the window is closed', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const a = await ok(s.api.call('remote.pair', {}));
  await ok(s.api.call('remote.configure', { enabled: false }));
  await ok(s.api.call('remote.configure', { enabled: true, port: 0 }));
  assert.equal((await request(s.remote.port, 'GET', new URL(a.url).pathname)).status, 410);
  const b = await ok(s.api.call('remote.pair', {}));
  await ok(s.api.call('remote.cancelPair', {}));
  assert.equal((await request(s.remote.port, 'GET', new URL(b.url).pathname)).status, 410);
});

test('privacy and duress codes don’t open anything on a phone', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  await ok(s.api.call('summary.save', { password: 'summary-pass-1' }));
  const { cookie } = await s.pairPhone();
  // Special codes are till codes: they never work on a phone.
  assert.equal((await s.signIn(cookie, 'Hosam', '2468')).error.code, 'invalid_code');
  assert.equal((await s.signIn(cookie, 'Hosam', '246800')).error.code, 'invalid_code');
});

test('bad requests are refused without harm', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const { cookie } = await s.pairPhone();
  const big = await request(s.port, 'POST', '/api', { cookie, body: 'x'.repeat(70_000) });
  assert.equal(big.status, 400);
  const junk = await request(s.port, 'POST', '/api', { cookie, body: '{not json' });
  assert.equal(junk.status, 400);
  const forged = await request(s.port, 'POST', '/api', { cookie: cookie.replace(/\.[^.]+$/, '.forged'), body: { method: 'app.status' } });
  assert.equal(JSON.parse(forged.body).error.code, 'not_paired');
  assert.equal((await request(s.port, 'DELETE', '/api')).status, 405);
  const off = await ok(s.api.call('remote.configure', { enabled: false }));
  assert.equal(off.running, false);
});

test('with Tailscale on the till, pairing uses its address so the phone works outside the shop', async (t) => {
  const db = memoryDb();
  let addresses = ['127.0.0.1'];
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hfpos-phone-'));
  fs.writeFileSync(path.join(staticDir, 'phone.html'), '<!doctype html>');
  const remote = new RemoteServer({ db, staticDir, addresses: () => addresses, makeApi: () => new Api(db, fakePlatform, { device: 'remote' }) });
  t.after(() => remote.stop());
  const api = new Api(db, { ...fakePlatform, remote });
  await ok(api.call('setup.run', SETUP));
  await ok(api.call('auth.login', { username: 'hosam', code: '1234' }));
  await ok(api.call('remote.configure', { enabled: true, port: 0 }));
  const first = await ok(api.call('remote.status', {}));
  assert.equal(first.tailscale, null);
  assert.equal((await ok(api.call('remote.pair', {}))).anywhere, false);

  // Tailscale is installed: the till now has a 100.x address as well.
  addresses = ['100.101.7.9', '127.0.0.1'];
  const info = await ok(api.call('remote.pair', {}));
  assert.equal(info.anywhere, true);
  assert.match(info.url, /^https:\/\/100\.101\.7\.9:/);
  const after = await ok(api.call('remote.status', {}));
  assert.equal(after.tailscale, '100.101.7.9');
  assert.notEqual(after.fingerprint, first.fingerprint, 'a new certificate names the Tailscale address');
  // The new certificate is served straight away.
  const served = await new Promise<string>((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: remote.port, path: '/', rejectUnauthorized: false }, (res) => {
      const cert = (res.socket as import('node:tls').TLSSocket).getPeerCertificate();
      res.resume();
      resolve(String(cert.fingerprint256).replace(/:/g, '').toLowerCase());
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(served, String(after.fingerprint).replace(/:/g, '').toLowerCase());
  const shopOnly = await ok(api.call('remote.pair', { address: '127.0.0.1' }));
  assert.equal(shopOnly.anywhere, false);
  const gone = await api.call('remote.pair', { address: '8.8.8.8' });
  assert.equal(!gone.ok && gone.error.code, 'invalid_input');
});
