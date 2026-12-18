import { memoryDatabase } from './postgres.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  renameSync,
  copyFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UsageLog } from '../../apps/server/src/usage.ts';
import { workspaceUsage } from '../../apps/server/src/workspace-usage.ts';
import { collectStats, overview, createMonitor, readUsage } from './monitor.mjs';
import { compose, plan } from './runtime.mjs';
import { createAccess } from './access.mjs';
import { createTeam } from './team.mjs';

const example = new URL('workspaces.example.json', import.meta.url);
const rows = plan(JSON.parse(readFileSync(example, 'utf8')));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cctun-monitor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'bob', 'data', 'state');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(root, 'team.json');
  copyFileSync(example, file);
  return { root, dir, file };
}

test('monthly totals count only unique inserts, survive pruning and restart, and roll over at UTC midnight', (t) => {
  const { root, dir } = fixture(t);
  let at = Date.parse('2026-12-31T23:59:58Z');
  const db = new DatabaseSync(':memory:');
  const log = new UsageLog(db, 35, 1);
  const ingest = (request_id, cost_usd) =>
    log.ingest({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                {
                  attributes: Object.entries({
                    'event.name': 'api_request',
                    'event.timestamp': new Date(at).toISOString(),
                    request_id,
                    cost_usd,
                    'session.id': 'secret',
                    model: 'private',
                    input_tokens: 10,
                    output_tokens: 12,
                    cache_read_tokens: 8,
                    cache_creation_tokens: 1,
                  }).map(([key, value]) => ({ key, value: { stringValue: String(value) } })),
                },
              ],
            },
          ],
        },
      ],
    });
  ingest('one', 0.8);
  const start = () => workspaceUsage(db, dir, 'bob', () => at);
  let meter = start();
  t.after(() => {
    meter.close();
    db.close();
  });
  ingest('two', 0.2);
  ingest('two', 0.2);
  ingest('three', 0);
  meter.publish();
  const data = { id: 'bob', month: '2026-12', at, requests: 3, tokens: 93, priced: 2, cost: 1 };
  assert.deepEqual(readUsage(root, 'bob', at), data);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'workspace-usage.json'), 'utf8')), data);
  log.prune(at);
  meter.close();
  meter = start();
  assert.deepEqual(readUsage(root, 'bob', at), data);
  at += 2000;
  assert.equal(readUsage(root, 'bob', at), null);
  meter.publish();
  assert.equal(readUsage(root, 'bob', at).requests, 0);
  ingest('four', 3);
  meter.publish();
  assert.equal(readUsage(root, 'bob', at).cost, 3);
});

test('container sampling selects only this team and normalizes docker units', async () => {
  const root = '/srv/cctun';
  let calls = 0;
  const run = async (command, args) => {
    calls++;
    assert.equal(command, 'docker');
    if (args[0] === 'ps')
      return {
        stdout: `000000000001 ${compose(root, rows[0]).name}\n000000000002 ${compose(root, rows[1]).name}\n000000000003 unrelated\n`,
      };
    assert.deepEqual(args.slice(-2), ['000000000001', '000000000002']);
    assert.ok(!args.includes('000000000003'));
    return { stdout: '000000000001\t145.12%\t1.5GiB / 2GiB\n000000000002\t0.01%\t32MiB / 4GiB\n' };
  };
  const stats = await collectStats(root, rows, run);
  assert.deepEqual(stats.get('alice'), { cpuPct: 145.12, usedMiB: 1536, limitMiB: 2048 });
  assert.equal(stats.get('bob').usedMiB, 32);
  assert.equal((await collectStats(root, [], run)).size, 0);
  assert.equal(calls, 3);
  assert.equal(overview(rows, { cores: 8, totalMiB: 16384 }).seats, 5);
  const full = overview(rows, { cores: 1, totalMiB: 8192 });
  assert.equal(full.over, true);
  assert.equal(full.seats, 0);
});

test('month budget persists separately, stale/partial data stays visible and collection failures are isolated', async (t) => {
  const { root, dir, file } = fixture(t);
  const team = createTeam({ root, file });
  const admin = { name: 'staff', role: 'admin' };
  const version = team.list().version;
  const change = { id: 'bob', cents: 1000, revision: 0 };
  const database = await memoryDatabase();
  t.after(() => database.close());
  let store = await createAccess(team, Date.now, database);
  await store.setBudget(admin, change, version);
  await store.close();
  store = await createAccess(team, Date.now, database);
  t.after(() => store.close());
  assert.equal((await store.budget('bob')).cents, 1000);
  assert.equal((await store.events())[0].action, 'budget');
  await assert.rejects(() => store.setBudget(admin, change, version), /stale/);
  await assert.rejects(
    () => store.setBudget(admin, { ...change, id: 'alice' }, version),
    /invalid/,
  );
  let calls = 0;
  const monitor = createMonitor(team, store, async () => {
    calls++;
    throw new Error('private');
  });
  const own = { role: 'employee', workspace: 'bob' };
  const item = async () => (await monitor(own)).items[0];
  assert.equal((await item()).cost, null);
  const now = Date.now();
  const data = {
    id: 'bob',
    at: now,
    month: new Date(now).toISOString().slice(0, 7),
    requests: 2,
    tokens: 150,
    priced: 1,
    cost: 8,
  };
  const path = join(dir, 'workspace-usage.json');
  const write = (extra) => writeFileSync(path, JSON.stringify({ ...data, ...extra }));
  write({});
  assert.equal((await item()).alert, 'near');
  assert.equal((await item()).partial, true);
  write({ cost: 10 });
  assert.equal((await item()).alert, 'over');
  write({ cost: 7.99 });
  assert.equal((await item()).alert, null);
  write({ cost: 0, priced: 0 });
  assert.equal((await item()).cost, null);
  write({ at: now - 190000 });
  if (new Date(now - 190000).getUTCMonth() === new Date(now).getUTCMonth())
    assert.equal((await item()).stale, true);
  assert.equal(calls, 0);
  const [first, second] = await Promise.all([monitor(admin), monitor(admin)]);
  assert.equal(first.unavailable, true);
  assert.equal(second.items[0].live, null);
  assert.equal(calls, 1);
  write({ id: 'alice' });
  assert.equal(readUsage(root, 'bob', now), null);
  write({ extra: 'unexpected' });
  assert.equal(readUsage(root, 'bob', now), null);
  write({});
  if (process.platform !== 'win32') {
    renameSync(path, path + '.previous');
    symlinkSync(path + '.previous', path);
    assert.equal(readUsage(root, 'bob', now), null);
  }
});
