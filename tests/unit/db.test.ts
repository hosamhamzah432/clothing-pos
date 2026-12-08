import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb } from './helpers.ts';
import { MIGRATIONS, migrate } from '../../src/main/db/migrations.ts';

test('migrations run once and record the schema version', () => {
  const db = memoryDb();
  assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, MIGRATIONS.length);
  assert.deepEqual(migrate(db), { from: MIGRATIONS.length, to: MIGRATIONS.length });
});

test('transactions roll back on error, including nested ones', () => {
  const db = memoryDb();
  assert.throws(() =>
    db.tx(() => {
      db.run("INSERT INTO settings (key, value_json) VALUES ('a', '1')");
      throw new Error('boom');
    }),
  );
  assert.equal(db.get('SELECT * FROM settings WHERE key = ?', 'a'), undefined);

  db.tx(() => {
    db.run("INSERT INTO settings (key, value_json) VALUES ('outer', '1')");
    assert.throws(() =>
      db.tx(() => {
        db.run("INSERT INTO settings (key, value_json) VALUES ('inner', '1')");
        throw new Error('inner fails');
      }),
    );
  });
  assert.ok(db.get('SELECT * FROM settings WHERE key = ?', 'outer'));
  assert.equal(db.get('SELECT * FROM settings WHERE key = ?', 'inner'), undefined);
});
