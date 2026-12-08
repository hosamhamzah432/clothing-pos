// A small database wrapper used by every service. It works over better-sqlite3 (in the app)
// and node:sqlite (in tests), which share the same prepare/run/get/all/exec shape.

export type SqlValue = string | number | bigint | null | Uint8Array;

interface RawStatement {
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlValue[]): unknown;
  all(...params: SqlValue[]): unknown[];
}

export interface RawDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): RawStatement;
}

export interface Db {
  exec(sql: string): void;
  run(sql: string, ...params: SqlValue[]): { changes: number; lastInsertRowid: number };
  get<T>(sql: string, ...params: SqlValue[]): T | undefined;
  all<T>(sql: string, ...params: SqlValue[]): T[];
  /** Runs fn atomically. Nested calls use savepoints. */
  tx<T>(fn: () => T): T;
}

export function wrapDb(raw: RawDatabase): Db {
  const cache = new Map<string, RawStatement>();
  let depth = 0;

  const stmt = (sql: string): RawStatement => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };

  return {
    exec(sql) {
      raw.exec(sql);
    },
    run(sql, ...params) {
      const r = stmt(sql).run(...params);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get<T>(sql: string, ...params: SqlValue[]) {
      return stmt(sql).get(...params) as T | undefined;
    },
    all<T>(sql: string, ...params: SqlValue[]) {
      return stmt(sql).all(...params) as T[];
    },
    tx<T>(fn: () => T): T {
      const savepoint = `sp_${depth}`;
      raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
      depth++;
      try {
        const result = fn();
        depth--;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
        return result;
      } catch (err) {
        depth--;
        raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        throw err;
      }
    },
  };
}

export const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
