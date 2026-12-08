import type { Db } from '../db/db.ts';
import { NOW_SQL } from '../db/db.ts';
import type { PrivacyConfig, SpecialCodeKind, SpecialCodeStatus } from '../../shared/types.ts';
import { AppError, invalid } from './errors.ts';
import { audit, type Actor } from './audit.ts';
import { prepareCode } from './codes.ts';

const KINDS: readonly SpecialCodeKind[] = ['privacy', 'duress'];
export const DEFAULT_PRIVACY_PCT = 30;

function assertKind(kind: string): asserts kind is SpecialCodeKind {
  if (!KINDS.includes(kind as SpecialCodeKind)) throw invalid('Unknown special code.');
}

function cleanConfig(kind: SpecialCodeKind, config: unknown): PrivacyConfig | Record<string, never> {
  if (kind !== 'privacy') return {};
  const pct = Number((config as PrivacyConfig | undefined)?.displayPct ?? DEFAULT_PRIVACY_PCT);
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw invalid('Display percentage must be a whole number from 1 to 100.');
  return { displayPct: pct };
}

export function listSpecialCodes(db: Db): SpecialCodeStatus[] {
  return KINDS.map((kind) => {
    const r = db.get<{ config_json: string; is_enabled: number }>(
      'SELECT config_json, is_enabled FROM special_codes WHERE kind = ?',
      kind,
    );
    return {
      kind,
      isSet: Boolean(r),
      isEnabled: r ? r.is_enabled === 1 : false,
      config: r ? JSON.parse(r.config_json) : kind === 'privacy' ? { displayPct: DEFAULT_PRIVACY_PCT } : {},
    };
  });
}

/** Sets or changes a special code. Pass code = null to keep the existing code and change only settings. */
export function saveSpecialCode(
  db: Db,
  actor: Actor,
  kind: string,
  input: { code: string | null; enabled: boolean; config?: unknown },
): void {
  assertKind(kind);
  const config = cleanConfig(kind, input.config);
  db.tx(() => {
    const existing = db.get<{ kind: string }>('SELECT kind FROM special_codes WHERE kind = ?', kind);
    if (input.code) {
      const { lookup, hash } = prepareCode(db, input.code, { specialKind: kind });
      db.run(
        `INSERT INTO special_codes (kind, code_lookup, code_hash, config_json, is_enabled) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(kind) DO UPDATE SET code_lookup = excluded.code_lookup, code_hash = excluded.code_hash,
           config_json = excluded.config_json, is_enabled = excluded.is_enabled, updated_at = ${NOW_SQL}`,
        kind,
        lookup,
        hash,
        JSON.stringify(config),
        input.enabled ? 1 : 0,
      );
    } else {
      if (!existing) throw invalid('Enter a code first.');
      db.run(
        `UPDATE special_codes SET config_json = ?, is_enabled = ?, updated_at = ${NOW_SQL} WHERE kind = ?`,
        JSON.stringify(config),
        input.enabled ? 1 : 0,
        kind,
      );
    }
    audit(db, actor, {
      action: 'special_codes.save',
      entity: 'special_code',
      entityId: kind,
      after: { enabled: input.enabled, config, codeChanged: Boolean(input.code) },
    });
  });
}

export function removeSpecialCode(db: Db, actor: Actor, kind: string): void {
  assertKind(kind);
  db.tx(() => {
    const r = db.run('DELETE FROM special_codes WHERE kind = ?', kind);
    if (r.changes === 0) throw new AppError('not_found', 'That code is not set.');
    audit(db, actor, { action: 'special_codes.remove', entity: 'special_code', entityId: kind });
  });
}

export function privacyPct(db: Db): number {
  const r = db.get<{ config_json: string }>("SELECT config_json FROM special_codes WHERE kind = 'privacy'");
  const pct = r ? Number((JSON.parse(r.config_json) as PrivacyConfig).displayPct) : DEFAULT_PRIVACY_PCT;
  return Number.isInteger(pct) && pct >= 1 && pct <= 100 ? pct : DEFAULT_PRIVACY_PCT;
}
