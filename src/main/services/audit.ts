import type { Db } from '../db/db.ts';
import type { AuditRow, SessionMode } from '../../shared/types.ts';

export interface Actor {
  userId: number | null;
  approverId?: number | null;
  mode?: SessionMode | null;
  device?: 'till' | 'remote';
}

export const SYSTEM_ACTOR: Actor = { userId: null, mode: null };

export interface AuditInput {
  action: string;
  entity?: string;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
}

export function audit(db: Db, actor: Actor, entry: AuditInput): void {
  db.run(
    `INSERT INTO audit_log (user_id, approver_id, session_mode, action_key, entity, entity_id, before_json, after_json, device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    actor.userId,
    actor.approverId ?? null,
    actor.mode ?? null,
    entry.action,
    entry.entity ?? null,
    entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
    entry.before === undefined ? null : JSON.stringify(entry.before),
    entry.after === undefined ? null : JSON.stringify(entry.after),
    actor.device ?? 'till',
  );
}

export interface AuditQuery {
  from?: string;
  to?: string;
  userId?: number;
  actionPrefix?: string;
  limit?: number;
  offset?: number;
}

interface AuditDbRow {
  id: number;
  at: string;
  user_id: number | null;
  user_name: string | null;
  approver_id: number | null;
  approver_name: string | null;
  session_mode: SessionMode | null;
  action_key: string;
  entity: string | null;
  entity_id: string | null;
  before_json: string | null;
  after_json: string | null;
  device: string;
}

export function listAudit(db: Db, q: AuditQuery = {}): { rows: AuditRow[]; total: number } {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.from) {
    where.push('a.at >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('a.at < ?');
    params.push(q.to);
  }
  if (q.userId) {
    where.push('(a.user_id = ? OR a.approver_id = ?)');
    params.push(q.userId, q.userId);
  }
  if (q.actionPrefix) {
    // Several prefixes can be given separated by "|", e.g. "product.|stock.".
    const prefixes = q.actionPrefix.split('|').filter(Boolean).slice(0, 8);
    where.push('(' + prefixes.map(() => "a.action_key LIKE ? ESCAPE '\\'").join(' OR ') + ')');
    for (const p of prefixes) params.push(p.replace(/[\\%_]/g, (c) => '\\' + c) + '%');
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
  const offset = Math.max(q.offset ?? 0, 0);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log a ${whereSql}`, ...params)?.n ?? 0;
  const rows = db.all<AuditDbRow>(
    `SELECT a.*, u.name AS user_name, ap.name AS approver_name
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN users ap ON ap.id = a.approver_id
       ${whereSql}
      ORDER BY a.id DESC
      LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      at: r.at,
      userId: r.user_id,
      userName: r.user_name,
      approverId: r.approver_id,
      approverName: r.approver_name,
      sessionMode: r.session_mode,
      actionKey: r.action_key,
      entity: r.entity,
      entityId: r.entity_id,
      before: r.before_json ? JSON.parse(r.before_json) : null,
      after: r.after_json ? JSON.parse(r.after_json) : null,
      device: r.device,
    })),
  };
}

export function addAlert(db: Db, kind: string, data: Record<string, unknown> = {}): void {
  db.run('INSERT INTO alerts (kind, data_json) VALUES (?, ?)', kind, JSON.stringify(data));
}
