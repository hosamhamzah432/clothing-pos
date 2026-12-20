import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { AppSettings, SettingsKey } from '../../shared/types.ts';
import { DEFAULT_SETTINGS } from '../../shared/types.ts';
import { invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { newSecret } from '../security/codes.ts';
import { PAYMENT_METHODS, type PaymentMethod } from '../../shared/sales.ts';
import { DRAWER_MODES, MAX_PAPER_MM, MIN_PAPER_MM, RECEIPT_BLOCK_TYPES, paperMm, type ReceiptBlock } from '../../shared/receipt.ts';

const PUBLIC_KEYS: readonly SettingsKey[] = ['store', 'appearance', 'region', 'security', 'sales', 'printer', 'receipt'];
const INTERNAL_PREFIX = '_';

function read<T>(db: Db, key: string): T | undefined {
  const row = db.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', key);
  return row ? (JSON.parse(row.value_json) as T) : undefined;
}

function write(db: Db, key: string, value: unknown): void {
  db.run(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = ${NOW_SQL}`,
    key,
    JSON.stringify(value),
  );
}

export function getSettings(db: Db): AppSettings {
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const key of PUBLIC_KEYS) {
    const stored = read<object>(db, key);
    if (stored) Object.assign(out[key], stored);
  }
  out.region.currency = { ...DEFAULT_SETTINGS.region.currency, ...out.region.currency };
  out.sales = { ...DEFAULT_SETTINGS.sales, ...out.sales };
  // Settings saved before the drawer choice existed: a drawer that opened on cash now opens on every sale.
  const storedPrinter = read<Partial<AppSettings['printer']>>(db, 'printer');
  if (storedPrinter && storedPrinter.drawerMode === undefined) out.printer.drawerMode = storedPrinter.openDrawerOnCash === false ? 'never' : 'every';
  out.printer.paperWidthMm = paperMm(out.printer.paperWidthMm);
  return out;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function validate<K extends SettingsKey>(key: K, value: AppSettings[K]): AppSettings[K] {
  switch (key) {
    case 'store': {
      const v = value as AppSettings['store'];
      const clean = {
        name: String(v.name ?? '').trim().slice(0, 80),
        nameAr: String(v.nameAr ?? '').trim().slice(0, 80),
        address: String(v.address ?? '').trim().slice(0, 200),
        addressAr: String(v.addressAr ?? '').trim().slice(0, 200),
        phone: String(v.phone ?? '').trim().slice(0, 40),
        taxNumber: String(v.taxNumber ?? '').trim().slice(0, 40),
      };
      if (!clean.name && !clean.nameAr) throw invalid('Store name is required.');
      return clean as AppSettings[K];
    }
    case 'appearance': {
      const v = value as AppSettings['appearance'];
      if (typeof v.themeId !== 'string' || !/^[a-z0-9-]{1,40}$/.test(v.themeId)) throw invalid('Unknown theme.');
      if (v.accent !== null && !HEX.test(String(v.accent))) throw invalid('Accent must be a color like #2E5AAC.');
      return { themeId: v.themeId, accent: v.accent } as AppSettings[K];
    }
    case 'region': {
      const v = value as AppSettings['region'];
      if (v.language !== 'en' && v.language !== 'ar') throw invalid('Language must be English or Arabic.');
      if (v.digits !== 'western' && v.digits !== 'arabic') throw invalid('Unknown digit style.');
      const c = v.currency;
      if (!c || ![0, 1, 2, 3].includes(c.decimals)) throw invalid('Decimal places must be 0 to 3.');
      if (!String(c.symbol).trim() || String(c.symbol).length > 6) throw invalid('Currency symbol is required.');
      if (c.symbolPosition !== 'before' && c.symbolPosition !== 'after') throw invalid('Unknown symbol position.');
      const weekStart = v.weekStart === undefined ? 6 : Number(v.weekStart);
      if (![0, 1, 6].includes(weekStart)) throw invalid('The week can start on Saturday, Sunday or Monday.');
      return {
        language: v.language,
        digits: v.digits,
        currency: {
          decimals: c.decimals,
          symbol: String(c.symbol).trim(),
          symbolAr: String(c.symbolAr ?? c.symbol).trim().slice(0, 6),
          symbolPosition: c.symbolPosition,
        },
        weekStart: weekStart as AppSettings['region']['weekStart'],
      } as AppSettings[K];
    }
    case 'security': {
      const v = value as AppSettings['security'];
      const m = Number(v.idleLockMinutes);
      if (!Number.isInteger(m) || m < 0 || m > 240) throw invalid('Auto-lock must be 0–240 minutes (0 turns it off).');
      return { idleLockMinutes: m } as AppSettings[K];
    }
    case 'sales': {
      const v = value as AppSettings['sales'];
      const returnDays = Number(v.returnDays);
      if (!Number.isInteger(returnDays) || returnDays < 0 || returnDays > 365) throw invalid('Return period must be 0–365 days.');
      const maxDiscountPct = Number(v.maxDiscountPct);
      if (!Number.isFinite(maxDiscountPct) || maxDiscountPct < 0 || maxDiscountPct > 100) throw invalid('Discount limit must be 0–100%.');
      const taxRateBp = Number(v.taxRateBp);
      if (!Number.isInteger(taxRateBp) || taxRateBp < 0 || taxRateBp > 5000) throw invalid('Tax rate must be 0–50%.');
      const methods = (Array.isArray(v.enabledMethods) ? v.enabledMethods : []).filter((m): m is PaymentMethod => PAYMENT_METHODS.includes(m));
      if (!methods.includes('cash')) methods.unshift('cash');
      const cashToleranceFils = v.cashToleranceFils === undefined ? DEFAULT_SETTINGS.sales.cashToleranceFils : Number(v.cashToleranceFils);
      if (!Number.isSafeInteger(cashToleranceFils) || cashToleranceFils < 0 || cashToleranceFils > 100_000) throw invalid('Cash tolerance must be 0–100.');
      return { returnDays, maxDiscountPct, taxRateBp, enabledMethods: [...new Set(methods)], allowNegativeStock: Boolean(v.allowNegativeStock), cashToleranceFils } as AppSettings[K];
    }
    case 'printer': {
      const v = value as AppSettings['printer'];
      if (!['none', 'driver', 'network', 'raw'].includes(v.transport)) throw invalid('Choose how the printer is connected.');
      const paper = Number(v.paperWidthMm);
      if (!Number.isInteger(paper) || paper < MIN_PAPER_MM || paper > MAX_PAPER_MM) throw invalid(`Paper width must be a whole number from ${MIN_PAPER_MM} to ${MAX_PAPER_MM} mm.`);
      const drawerMode = DRAWER_MODES.includes(v.drawerMode) ? v.drawerMode : 'every';
      const drawerPort = String(v.drawerPort ?? '').trim().toUpperCase();
      if (drawerPort && !/^COM\d{1,3}$/.test(drawerPort)) throw invalid('The drawer port must look like COM3 (or leave it empty).');
      const host = String(v.host ?? '').trim();
      if (v.transport === 'network' && !/^[a-zA-Z0-9.-]{1,253}$/.test(host)) throw invalid('Enter the printer’s IP address, e.g. 192.168.1.50.');
      const port = Number(v.port ?? 9100);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid('Port must be between 1 and 65535.');
      const copies = Number(v.copies ?? 1);
      if (!Number.isInteger(copies) || copies < 1 || copies > 5) throw invalid('Copies must be 1 to 5.');
      return {
        transport: v.transport, printerName: String(v.printerName ?? '').slice(0, 200), host, port,
        paperWidthMm: paper, autoPrint: Boolean(v.autoPrint), copies,
        openDrawerOnCash: drawerMode !== 'never', drawerMode, drawerPort, cut: Boolean(v.cut),
      } as AppSettings[K];
    }
    case 'receipt': {
      const v = value as AppSettings['receipt'];
      if (!['en', 'ar', 'both'].includes(v.language)) throw invalid('Choose the receipt language.');
      const blocks = (Array.isArray(v.blocks) ? v.blocks : []).slice(0, 60).map((blk, i): ReceiptBlock => {
        if (!RECEIPT_BLOCK_TYPES.includes(blk.type)) throw invalid('Unknown receipt block.');
        return {
          id: String(blk.id ?? `b${i}`).slice(0, 40),
          type: blk.type,
          show: Boolean(blk.show),
          align: ['start', 'center', 'end'].includes(blk.align) ? blk.align : 'start',
          size: ['s', 'm', 'l'].includes(blk.size) ? blk.size : 'm',
          bold: Boolean(blk.bold),
          ...(blk.textEn !== undefined ? { textEn: String(blk.textEn).slice(0, 300) } : {}),
          ...(blk.textAr !== undefined ? { textAr: String(blk.textAr).slice(0, 300) } : {}),
          ...(blk.detail !== undefined ? { detail: Boolean(blk.detail) } : {}),
        };
      });
      if (!blocks.some((x) => x.type === 'items' && x.show) || !blocks.some((x) => x.type === 'totals' && x.show)) {
        throw invalid('The receipt must show the items and the total.');
      }
      return { language: v.language, blocks } as AppSettings[K];
    }
    default:
      throw invalid('Unknown setting.');
  }
}

export function updateSettings<K extends SettingsKey>(db: Db, actor: Actor, key: K, value: AppSettings[K]): AppSettings {
  if (!PUBLIC_KEYS.includes(key)) throw invalid('Unknown setting.');
  const clean = validate(key, value);
  db.tx(() => {
    const before = getSettings(db)[key];
    write(db, key, clean);
    audit(db, actor, { action: `settings.${key}`, entity: 'settings', entityId: key, before, after: clean });
  });
  return getSettings(db);
}

/** Settings the app uses internally and never sends to the screen. */
export function getInternal<T>(db: Db, key: string): T | undefined {
  return read<T>(db, INTERNAL_PREFIX + key);
}

export function setInternal(db: Db, key: string, value: unknown): void {
  write(db, INTERNAL_PREFIX + key, value);
}

export function installSecret(db: Db): string {
  let secret = getInternal<string>(db, 'install_secret');
  if (!secret) {
    secret = newSecret();
    setInternal(db, 'install_secret', secret);
  }
  return secret;
}
