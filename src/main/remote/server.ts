// The till as a small HTTPS server for paired phones, on the shop's own network.
//
// Pairing: the owner shows a QR code (a one-time link, valid 10 minutes). Opening it gives that phone a
// long random device key in a cookie (stored here only as a hash). Every request needs that key, and then
// the person signs in with their own code, exactly as at the till. Phones can only look: a fixed list of
// read-only methods is all that is passed on, and only for people allowed "phone access".
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Db } from '../db/db.ts';
import { addAlert, audit, type Actor } from '../services/audit.ts';
import { AppError, invalid } from '../services/errors.ts';
import { getInternal, getSettings, setInternal } from '../services/settings.ts';
import { sessionLevel } from '../services/access.ts';
import { encodeQr } from '../../shared/qr.ts';
import { STORES } from '../../shared/stores.ts';
import { storeOf } from '../services/stores.ts';
import { PHONE_METHODS, type PairingInfo, type RemoteDevice, type RemoteStatus } from '../../shared/phone.ts';
import type { ApiResult, Session } from '../../shared/types.ts';
import { makeSelfSigned, type TlsIdentity } from './cert.ts';

/** What the server needs from an API instance (one per phone, so each has its own sign-in). */
export interface PhoneApi {
  call(method: string, args: unknown): Promise<ApiResult<unknown>>;
}

interface Config {
  enabled: boolean;
  port: number;
}

const DEFAULT: Config = { enabled: false, port: 8443 };
const PAIR_MS = 10 * 60_000;

const MAX_BODY = 64 * 1024;
/** Wrong codes from all phones together before phone sign-in pauses. */
const REMOTE_FAILS = 20;
const REMOTE_WINDOW_MS = 15 * 60_000;
const REMOTE_LOCK_MS = 15 * 60_000;
const OPEN_METHODS = new Set(['app.status', 'phone.people', 'auth.phoneLogin', 'auth.logout']);
/** Wrong PINs from one phone before that phone is removed (it would need pairing again at the till). */
const DEVICE_FAILS = 10;
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Tailscale gives each device an address in 100.64.0.0/10; it reaches the till from anywhere. */
export function isTailscaleAddress(ip: string): boolean {
  const p = ip.split('.').map(Number);
  return p.length === 4 && p[0] === 100 && p[1] >= 64 && p[1] <= 127;
}

/** IPv4 addresses on this computer's networks: Tailscale first (works anywhere), then the shop network. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  const rank = (ip: string) => (isTailscaleAddress(ip) ? 2 : /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ? 1 : 0);
  return [...new Set(out)].sort((a, b) => rank(b) - rank(a));
}

export class RemoteServer {
  private readonly db: Db;
  private readonly staticDir: string;
  private readonly makeApi: () => PhoneApi;
  private readonly now: () => number;
  private readonly addresses: () => string[];
  private server: https.Server | null = null;
  private runningPort = 0;
  private error: 'port_in_use' | 'start_failed' | null = null;
  private readonly pairings = new Map<string, number>();
  private readonly apis = new Map<number, PhoneApi>();
  private readonly seen = new Map<number, number>();
  private failures: number[] = [];
  private readonly deviceFailures = new Map<number, number[]>();
  private lockedUntil = 0;

  constructor(opts: { db: Db; staticDir: string; makeApi: () => PhoneApi; now?: () => number; addresses?: () => string[] }) {
    this.db = opts.db;
    this.staticDir = opts.staticDir;
    this.makeApi = opts.makeApi;
    this.now = opts.now ?? Date.now;
    this.addresses = opts.addresses ?? lanAddresses;
  }

  private config(): Config {
    // Each shop has its own port, so both shops' phones can work at once.
    return { ...DEFAULT, port: STORES[storeOf(this.db)].phonePort, ...(getInternal<Partial<Config>>(this.db, 'remote') ?? {}) };
  }

  /**
   * The till's certificate. It names the addresses it answers on; when a Tailscale address appears that
   * it doesn't name yet (Tailscale was just installed), a new one is made so phones outside can connect.
   */
  private identity(): TlsIdentity {
    let id = getInternal<TlsIdentity & { ips?: string[] }>(this.db, 'remote_tls');
    const now = this.addresses();
    const missing = now.filter(isTailscaleAddress).some((ip) => !(id?.ips ?? []).includes(ip));
    if (!id || missing) {
      const store = getSettings(this.db).store.name || 'Clothing POS';
      const ips = [...new Set([...(id?.ips ?? []), ...now])].slice(0, 20);
      id = { ...makeSelfSigned(`${store} till`, ips), ips };
      setInternal(this.db, 'remote_tls', id);
    }
    return id;
  }

  // ---- control (from Settings) --------------------------------------------

  /** Starts or stops the server to match the saved setting (called at start-up and after changes). */
  async apply(): Promise<void> {
    const c = this.config();
    if (!c.enabled) return this.stop();
    if (this.server && this.runningPort === c.port) return;
    await this.stop();
    const id = this.identity();
    const server = https.createServer({ key: id.key, cert: id.cert, minVersion: 'TLSv1.2' }, (req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) this.json(res, 500, { ok: false, error: { code: 'internal', message: 'Something went wrong.' } });
      });
    });
    server.requestTimeout = 15_000;
    server.headersTimeout = 10_000;
    await new Promise<void>((resolve) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        this.error = err.code === 'EADDRINUSE' ? 'port_in_use' : 'start_failed';
        this.server = null;
        resolve();
      });
      server.listen(c.port, '0.0.0.0', () => {
        this.error = null;
        this.server = server;
        this.runningPort = (server.address() as { port: number }).port;
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    this.runningPort = 0;
    // Outstanding QR links die with the server, and phones are signed out.
    this.pairings.clear();
    await this.signOutAll();
    if (s) {
      await new Promise<void>((r) => {
        s.close(() => r());
        s.closeAllConnections();
      });
    }
  }

  private async signOutAll(): Promise<void> {
    for (const api of this.apis.values()) await api.call('auth.logout', undefined).catch(() => undefined);
    this.apis.clear();
  }

  /** Cancels any QR link that hasn't been used yet (the pairing window was closed). */
  cancelPairing(): void {
    this.pairings.clear();
  }

  /** Each shop's pairing cookie has its own name, so one phone can be paired with both shops. */
  private get cookie(): string {
    const store = storeOf(this.db);
    return store === 'hosam' ? 'hfpos_device' : `hfpos_device_${store}`;
  }

  /** The port actually listened on (tests use port 0 to get a free one). */
  get port(): number {
    return this.runningPort;
  }

  status(): RemoteStatus {
    const c = this.config();
    const id = getInternal<TlsIdentity>(this.db, 'remote_tls');
    return {
      enabled: c.enabled,
      running: this.server !== null,
      port: this.runningPort || c.port,
      addresses: this.addresses(),
      tailscale: this.addresses().find(isTailscaleAddress) ?? null,
      fingerprint: id?.fingerprint ?? null,
      error: c.enabled ? this.error : null,
      devices: this.db
        .all<{ id: number; name: string; created_at: string; last_seen_at: string | null; last_user: string | null; revoked_at: string | null }>(
          `SELECT d.id, d.name, d.created_at, d.last_seen_at, u.name AS last_user, d.revoked_at
             FROM remote_devices d LEFT JOIN users u ON u.id = d.last_user_id ORDER BY d.revoked_at IS NOT NULL, d.id DESC`,
        )
        .map((d): RemoteDevice => ({ id: d.id, name: d.name, createdAt: d.created_at, lastSeenAt: d.last_seen_at, lastUser: d.last_user, revoked: d.revoked_at !== null })),
    };
  }

  async configure(actor: Actor, input: { enabled?: boolean; port?: number }): Promise<RemoteStatus> {
    const c = this.config();
    const port = input.port === undefined ? c.port : Number(input.port);
    if (!Number.isInteger(port) || ((port < 1024 || port > 65535) && port !== 0)) throw invalid('Choose a port between 1024 and 65535.');
    // The other shop's phones use their own port.
    const mine = storeOf(this.db);
    if (Object.values(STORES).some((x) => x.id !== mine && x.phonePort === port)) throw invalid('That port belongs to the other shop. Choose another.');
    const next: Config = { enabled: input.enabled ?? c.enabled, port };
    setInternal(this.db, 'remote', next);
    this.pairings.clear();
    audit(this.db, actor, { action: 'remote.configure', entity: 'remote', before: c, after: next });
    await this.apply();
    return this.status();
  }

  /**
   * A one-time link (and QR code) for one phone, valid for ten minutes. With Tailscale on the till the
   * link uses its Tailscale address, so the phone keeps working in the shop and away from it.
   */
  pair(actor: Actor, wanted?: string | null): PairingInfo {
    if (!this.server) throw new AppError('conflict', 'Turn on phone access first.');
    const list = this.addresses();
    if (wanted && !list.includes(wanted)) throw invalid('That address isn’t on this computer any more.');
    const address = wanted || list[0];
    // Tailscale may have been switched on since the server started: answer with a certificate that names it.
    const before = getInternal<TlsIdentity>(this.db, 'remote_tls')?.fingerprint;
    const id = this.identity();
    if (id.fingerprint !== before) this.server.setSecureContext({ key: id.key, cert: id.cert });
    if (!address) throw new AppError('conflict', 'This computer isn’t connected to a network.');
    for (const [t, exp] of this.pairings) if (exp < this.now()) this.pairings.delete(t);
    const token = crypto.randomBytes(18).toString('base64url');
    const expires = this.now() + PAIR_MS;
    this.pairings.set(sha256(token), expires);
    audit(this.db, actor, { action: 'remote.pair', entity: 'remote' });
    const url = `https://${address}:${this.runningPort}/pair/${token}`;
    return { url, qr: encodeQr(url), expiresAt: new Date(expires).toISOString(), anywhere: isTailscaleAddress(address) };
  }

  revoke(actor: Actor, id: number): RemoteStatus {
    const row = this.db.get<{ id: number; name: string }>('SELECT id, name FROM remote_devices WHERE id = ? AND revoked_at IS NULL', id);
    if (!row) throw new AppError('not_found', 'That phone isn’t paired.');
    this.db.run("UPDATE remote_devices SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", id);
    const api = this.apis.get(id);
    this.apis.delete(id);
    void api?.call('auth.logout', undefined);
    audit(this.db, actor, { action: 'remote.revoke', entity: 'remote_device', entityId: id, before: { name: row.name } });
    return this.status();
  }

  // ---- requests ---------------------------------------------------------------

  private headers(res: ServerResponse, extra: Record<string, string> = {}) {
    for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) res.setHeader(k, v);
  }

  private json(res: ServerResponse, status: number, body: unknown) {
    this.headers(res, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.writeHead(status);
    res.end(JSON.stringify(body));
  }

  private page(res: ServerResponse, status: number, title: string, text: string) {
    this.headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.writeHead(status);
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;max-width:32rem;margin:auto"><h1 style="font-size:1.3rem">${esc(title)}</h1><p>${esc(text)}</p></body></html>`);
  }

  private device(req: IncomingMessage): number | null {
    const raw = (req.headers.cookie ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${this.cookie}=`));
    if (!raw) return null;
    const [idPart, secret] = raw.slice(this.cookie.length + 1).split('.');
    const id = Number(idPart);
    if (!Number.isSafeInteger(id) || !secret || secret.length > 100) return null;
    const row = this.db.get<{ token_hash: string }>('SELECT token_hash FROM remote_devices WHERE id = ? AND revoked_at IS NULL', id);
    if (!row) return null;
    const a = Buffer.from(row.token_hash, 'hex');
    const b = Buffer.from(sha256(secret), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'https://till');
    const p = url.pathname;

    if (req.method === 'GET' && p.startsWith('/pair/')) return this.handlePair(req, res, p.slice(6));
    if (req.method === 'POST' && p === '/api') return this.handleApi(req, res);
    if (req.method === 'GET' || req.method === 'HEAD') return this.handleStatic(res, p);
    this.json(res, 405, { ok: false, error: { code: 'invalid_input', message: 'Not allowed.' } });
  }

  private handlePair(req: IncomingMessage, res: ServerResponse, token: string) {
    const key = sha256(token);
    const exp = this.pairings.get(key);
    if (!exp || exp < this.now()) {
      this.pairings.delete(key);
      return this.page(res, 410, 'This link has expired', 'Ask for a new QR code in Settings → Phone access on the till, and scan it within 10 minutes.');
    }
    // One phone per link.
    this.pairings.delete(key);
    const secret = crypto.randomBytes(32).toString('base64url');
    const ua = String(req.headers['user-agent'] ?? '');
    const kind = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android phone' : 'Phone';
    const { lastInsertRowid } = this.db.run('INSERT INTO remote_devices (name, token_hash) VALUES (?, ?)', kind, sha256(secret));
    audit(this.db, { userId: null, device: 'remote' }, { action: 'remote.paired', entity: 'remote_device', entityId: lastInsertRowid, after: { name: kind } });
    this.headers(res, {
      'Set-Cookie': `${this.cookie}=${lastInsertRowid}.${secret}; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Strict`,
      Location: '/',
      'Cache-Control': 'no-store',
    });
    res.writeHead(303);
    res.end();
  }

  private async readBody(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) throw invalid('Request too large.');
      chunks.push(chunk as Buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  }

  private async handleApi(req: IncomingMessage, res: ServerResponse) {
    const fail = (status: number, code: string, message: string) => this.json(res, status, { ok: false, error: { code, message } });
    // Only this page may call (no other site, no form posts).
    const host = req.headers.host ?? '';
    if (req.headers['x-hfpos'] !== '1' || req.headers.origin !== `https://${host}`) return fail(403, 'denied', 'Not allowed.');
    const deviceId = this.device(req);
    if (deviceId === null) return fail(401, 'not_paired', 'This phone isn’t paired with the till.');

    let body: { method?: unknown; args?: unknown };
    try {
      body = (await this.readBody(req)) as typeof body;
    } catch {
      return fail(400, 'invalid_input', 'Bad request.');
    }
    const method = String(body?.method ?? '');
    if (!(PHONE_METHODS as readonly string[]).includes(method)) return fail(403, 'denied', 'Phones can’t do that.');
    // Phones only look: approval codes (which are till codes) are never accepted from them.
    const args = body.args && typeof body.args === 'object' ? { ...(body.args as Record<string, unknown>) } : body.args;
    if (args && typeof args === 'object') delete (args as Record<string, unknown>).approvalCode;

    let api = this.apis.get(deviceId);
    if (!api) this.apis.set(deviceId, (api = this.makeApi()));

    if (method === 'auth.phoneLogin') {
      if (this.lockedUntil > this.now()) return this.json(res, 200, { ok: false, error: { code: 'locked', message: 'Too many wrong PINs from phones. Try again later.', retryAfterMs: this.lockedUntil - this.now() } });
      const wrong = { ok: false, error: { code: 'invalid_code', message: 'That PIN isn’t right.' } };
      const r = await api.call(method, args);
      if (!r.ok) {
        if (r.error.code === 'invalid_code' || r.error.code === 'locked') this.noteFailure(deviceId);
        return this.json(res, 200, r.error.code === 'locked' ? r : wrong);
      }
      // Signed in (people without phone access already failed like a wrong PIN, before any sign-in).
      const session = (r.data as { session: Session | null }).session;
      if (!session || sessionLevel(this.db, session, 'remote.view') !== 'allowed') {
        await api.call('auth.logout', undefined);
        return this.json(res, 200, wrong);
      }
      this.touch(deviceId, session.userId, true);
      return this.json(res, 200, r);
    }

    if (!OPEN_METHODS.has(method)) {
      const st = await api.call('app.status', undefined);
      const session = st.ok ? (st.data as { session: Session | null }).session : null;
      if (!session) return this.json(res, 200, { ok: false, error: { code: 'not_signed_in', message: 'Enter your code to continue.' } });
      if (sessionLevel(this.db, session, 'remote.view') !== 'allowed') return fail(403, 'denied', 'Phone access isn’t allowed for you.');
      this.touch(deviceId, session.userId);
    }
    this.json(res, 200, await api.call(method, args));
  }

  /**
   * Wrong PINs: a phone that keeps guessing is removed (and the owner alerted) without affecting other
   * phones; a burst from several phones together pauses phone sign-in for a while.
   */
  private noteFailure(deviceId: number) {
    const now = this.now();
    const mine = (this.deviceFailures.get(deviceId) ?? []).filter((t) => now - t < 24 * 3600_000);
    mine.push(now);
    this.deviceFailures.set(deviceId, mine);
    if (mine.length >= DEVICE_FAILS) {
      this.deviceFailures.delete(deviceId);
      const row = this.db.get<{ name: string }>('SELECT name FROM remote_devices WHERE id = ? AND revoked_at IS NULL', deviceId);
      if (row) {
        this.db.run("UPDATE remote_devices SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", deviceId);
        this.apis.delete(deviceId);
        audit(this.db, { userId: null, device: 'remote' }, { action: 'remote.revoke', entity: 'remote_device', entityId: deviceId, after: { name: row.name, reason: 'wrong PINs' } });
      }
      addAlert(this.db, 'failed_codes', { attempts: mine.length, device: 'remote', removed: row?.name ?? null });
    }
    this.failures = this.failures.filter((t) => now - t < REMOTE_WINDOW_MS);
    this.failures.push(now);
    if (this.failures.length >= REMOTE_FAILS) {
      this.lockedUntil = now + REMOTE_LOCK_MS;
      addAlert(this.db, 'failed_codes', { attempts: this.failures.length, device: 'remote' });
      this.failures = [];
    }
  }

  /** Remembers when a phone was last used (at most once a minute). */
  private touch(deviceId: number, userId: number, force = false) {
    const now = this.now();
    if (!force && now - (this.seen.get(deviceId) ?? 0) < 60_000) return;
    this.seen.set(deviceId, now);
    this.db.run('UPDATE remote_devices SET last_seen_at = ?, last_user_id = ? WHERE id = ?', new Date(now).toISOString(), userId, deviceId);
  }

  private handleStatic(res: ServerResponse, p: string) {
    let file: string;
    if (p === '/' || p === '/index.html') file = path.join(this.staticDir, 'phone.html');
    else if (/^\/assets\/[A-Za-z0-9._-]+$/.test(p)) file = path.join(this.staticDir, 'assets', path.basename(p));
    else if (p === '/manifest.webmanifest') file = path.join(this.staticDir, 'phone.webmanifest');
    else return this.page(res, 404, 'Not found', 'Open the address shown on the till.');
    const type = p === '/' || p === '/index.html' ? 'text/html; charset=utf-8' : TYPES[path.extname(file)];
    if (!type || !fs.existsSync(file)) return this.page(res, 404, 'Not found', 'Open the address shown on the till.');
    this.headers(res, { 'Content-Type': type, 'Cache-Control': p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store' });
    res.writeHead(200);
    res.end(fs.readFileSync(file));
  }
}
