import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, chmodSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { config, memoryDatabase, schema, checkLegacy, transaction } from './postgres.mjs';
import { saveSettings, migrate } from './setup-db.mjs';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'cctun-pg-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
test(
  'database configuration protects secrets and preserves special characters',
  { skip: process.platform === 'win32' },
  (t) => {
    const root = temp(t);
    const file = join(root, 'postgres.json');
    saveSettings(root, 'external', 'db.example.org\n5432\ncctun\nadmin\nyes\n !:#@/? abc \\ \n');
    assert.equal(config(root).password, ' !:#@/? abc \\ ');
    assert.equal(config(root).ssl, true);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.throws(() => saveSettings(root, 'docker', ''));
    chmodSync(file, 0o644);
    assert.throws(() => config(root));
  },
);
test(
  'migration preserves credentials, budgets and history and refuses a second import',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temp(t);
    const file = join(root, 'team.json');
    const path = file + '.console.sqlite';
    writeFileSync(path, '', { mode: 0o600 });
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE accounts(name,role,workspace,salt,hash,invite,expires,disabled,generation);
 CREATE TABLE budgets(id,cents,revision); CREATE TABLE audit(seq,time,actor,role,action,id,status);
 INSERT INTO accounts VALUES('owner','admin',NULL,'salt',x'0304',NULL,NULL,0,2);
 INSERT INTO budgets VALUES('bob',300,4); INSERT INTO audit VALUES(42,'at','owner','admin','login','owner','ok');`);
    old.close();
    const db = await memoryDatabase();
    t.after(() => db.close());
    await schema(db, 'ai.example.org');
    await assert.rejects(checkLegacy(db, file), /migrate-sqlite/);
    await migrate(db, path);
    await checkLegacy(db, file);
    assert.equal(
      Buffer.from((await db.query('SELECT hash FROM cctun_accounts')).rows[0].hash).toString('hex'),
      '0304',
    );
    assert.equal((await db.query('SELECT revision FROM cctun_budgets')).rows[0].revision, 4);
    assert.equal((await db.query('SELECT actor FROM cctun_audit')).rows[0].actor, 'owner');
    await assert.rejects(migrate(db, path), /已完成/);
    await assert.rejects(schema(db, 'wrong.example.org'), /域名/);
  },
);

test('existing PostgreSQL employee bindings migrate once and revoked grants stay revoked', async (t) => {
  const db = await memoryDatabase();
  t.after(() => db.close());
  await db.query(
    `CREATE TABLE cctun_accounts(name TEXT PRIMARY KEY,role TEXT NOT NULL,workspace TEXT UNIQUE,CHECK((role='employee') = (workspace IS NOT NULL)))`,
  );
  await db.query("INSERT INTO cctun_accounts VALUES('staff','employee','alice')");
  await schema(db, 'ai.example.org');
  assert.deepEqual((await db.query('SELECT * FROM cctun_grants')).rows, [
    { name: 'staff', workspace: 'alice' },
  ]);
  await db.query('DELETE FROM cctun_grants');
  await schema(db, 'ai.example.org');
  assert.deepEqual((await db.query('SELECT * FROM cctun_grants')).rows, []);
});

test('a connection dropped mid-transaction rejects the call instead of crashing the process', async () => {
  const released = [];
  const client = Object.assign(new EventEmitter(), {
    async query(sql) {
      if (sql === 'SELECT 2') throw new Error('Client has encountered a connection error');
      if (sql === 'ROLLBACK') throw new Error('not queryable');
      return { rows: [] };
    },
    release: (error) => released.push(error),
  });
  const pool = { connect: async () => client };
  await assert.rejects(
    transaction(pool, async (tx) => {
      await tx.query('SELECT 1');
      client.emit('error', new Error('terminating connection due to administrator command'));
      await tx.query('SELECT 2');
    }),
    /connection error/,
  );
  assert.equal(client.listenerCount('error'), 0);
  assert.equal(released.length, 1);
  assert.match(released[0].message, /administrator command/);
  const healthy = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [] }),
    release: (error) => released.push(error),
  });
  assert.equal(await transaction({ connect: async () => healthy }, async () => 7), 7);
  assert.equal(released[1], undefined);
});
