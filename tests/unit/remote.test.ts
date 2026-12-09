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
  await ok(api.call('auth.login', { code: '1234' }));
  const roles = await ok(api.call('roles.list', {}));
  await ok(api.call('users.create', { name: 'Omar', roleId: roles.find((r) => r.key === 'sales_rep')!.id, language: 'ar', commissionBp: 0, code: '5555' }));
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
  return { db, api, remote, port, call, pairPhone, tick: (ms: number) => (clock += ms) };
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
  await ok(s.api.call('auth.login', { code: '1234' })); // the till locked itself while we waited

  // Other sites can't call it.
  const csrf = await request(s.port, 'POST', '/api', { cookie, body: { method: 'app.status' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(csrf.status, 403);

  assert.equal((await s.call(cookie, 'phone.today')).error.code, 'not_signed_in');
  const rep = await s.call(cookie, 'auth.login', { code: '5555' });
  assert.equal(rep.error.code, 'denied', 'sales reps don’t have phone access by default');
  const owner = await s.call(cookie, 'auth.login', { code: '1234' });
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

test('phone sign-in pauses after too many wrong codes from phones, and raises an alert', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  const a = await s.pairPhone();
  const b = await s.pairPhone();
  for (let i = 0; i < 10; i++) await s.call(i % 2 ? a.cookie : b.cookie, 'auth.login', { code: String(1000 + i) });
  const r = await s.call(a.cookie, 'auth.login', { code: '1234' });
  assert.equal(r.error.code, 'locked', 'even the right code waits');
  assert.ok(s.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM alerts WHERE kind = 'failed_codes'")!.n >= 1);
  s.tick(16 * 60_000);
  await ok(s.api.call('auth.login', { code: '1234' }));
  // Each phone also has its own lock from the till's normal rules; a fresh phone can sign in again.
  const c = await s.pairPhone();
  assert.equal((await s.call(c.cookie, 'auth.login', { code: '1234' })).ok, true);
});

test('privacy view on a phone gets reduced figures and no list of sales', async (t) => {
  const s = await setup();
  t.after(() => s.remote.stop());
  await ok(s.api.call('special.save', { kind: 'privacy', code: '2468', enabled: true, config: { displayPct: 30 } }));
  const { cookie } = await s.pairPhone();
  assert.equal((await s.call(cookie, 'auth.login', { code: '2468' })).ok, true);
  const today = await s.call(cookie, 'phone.today');
  assert.equal(today.data.scaled, true);
  assert.deepEqual(today.data.recent, []);
  assert.equal(today.data.shift.expectedCashFils, null);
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
