import { saveProxy } from './proxy-auth.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, compose, operate, preview } from './workspaces.mjs';
import { startAdmin } from './admin.mjs';
const example = () =>
  JSON.parse(readFileSync(new URL('./workspaces.example.json', import.meta.url)));
const rows = plan(example());

test('a plan rejects conflicting allocations, unknown templates and credentials in proxy addresses', () => {
  for (const bad of [
    { id: 'alice' },
    { port: 18001 },
    { network: 'unknown' },
    { id: 'keys' },
    { id: '../bad' },
    { cpus: 0 },
    { memoryMiB: 50 },
  ]) {
    const input = example();
    Object.assign(input.employees[1], bad);
    assert.throws(() => plan(input));
  }
  for (const proxy of [
    'socks5://host:8000',
    'http://user:secret@host:8080',
    'https://proxy:99999',
    'http://host:0',
  ]) {
    const input = example();
    input.networks.office.proxy = proxy;
    assert.throws(
      () => plan(input),
      (e) => !e.message.includes('secret') && e.message.includes('networks.office.proxy'),
    );
  }
  assert.ok(!JSON.stringify(preview(rows)).includes('proxy.example.com'));
  const service = compose('/srv/one', rows[0]).services.proxy;
  assert.deepEqual(compose('/srv/one', rows[0]).services.relay.ports, ['127.0.0.1:18001:8787']);
  assert.deepEqual(service.networks, ['private']);
  assert.equal(compose('/srv/one', rows[0]).networks.private.internal, true);
  assert.equal(service.environment.HTTPS_PROXY, 'http://egress-only:3128');
  assert.equal(compose('/srv/one', rows[1]).services.relay.environment.UPSTREAM, rows[1].proxy);
  assert.notEqual(compose('/srv/one', rows[0]).name, compose('/srv/two', rows[0]).name);
});

test(
  'per-employee retry, state isolation, durable stop and explicit re-enable',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'cctun-fleet-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const row of rows) saveProxy(root, row, { username: 'demo-user', password: 'test-only' });
    const calls = [];
    const run = async (command, args) => {
      assert.equal(command, 'docker');
      calls.push(args);
      return { stdout: '[{"State":"running","Health":"healthy"}]' };
    };
    const execute = (op, which = rows) => operate(root, which, op, run, process.getuid());
    const statuses = async (...args) => (await execute(...args)).map((r) => r.status);
    assert.deepEqual(await statuses('status'), ['unprovisioned', 'unprovisioned']);
    assert.deepEqual(await statuses('apply'), ['healthy', 'failed']);
    const service = (id) => readFileSync(join(root, id, 'config/service.env'), 'utf8');
    const saved = service('alice');
    mkdirSync(join(root, 'keys'), { mode: 0o700 });
    const key = 'sk-ant-api03-' + 'k'.repeat(38);
    writeFileSync(join(root, 'keys/bob'), key, { mode: 0o600 });
    const retried = await execute('apply', [rows[1]]);
    assert.equal(retried[0].status, 'healthy');
    assert.notEqual(service('bob'), saved);
    assert.equal(statSync(join(root, 'bob/data/state/credentials.json')).mode & 0o777, 0o600);
    assert.ok(
      !JSON.stringify([
        retried,
        calls,
        service('bob'),
        readFileSync(join(root, 'bob/compose.json'), 'utf8'),
      ]).includes(key),
    );
    assert.deepEqual(
      (await execute('apply')).map((r) => r.provision),
      ['existing', 'existing'],
    );
    assert.equal(service('alice'), saved);
    await assert.rejects(execute('stop'));
    const modified = { ...rows[0], cpus: 2 };
    assert.deepEqual(await statuses('apply', [modified]), ['failed']);
    assert.deepEqual(await statuses('stop', [modified]), ['disabled']);
    assert.equal(calls.at(-1).at(-1), 'stop');
    assert.deepEqual(await statuses('status'), ['stop-pending', 'healthy']);
    calls.length = 0;
    assert.deepEqual(await statuses('apply'), ['disabled', 'healthy']);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes(compose(root, rows[1]).name));
    assert.deepEqual(await statuses('enable', [rows[0]]), ['healthy']);
    assert.deepEqual(await statuses('apply', [{ ...rows[0], id: 'carol' }]), ['failed']);
    assert.equal(service('alice'), saved);
    const checked = await operate(root, [rows[0]], 'check', async (_, args) => {
      assert.deepEqual(args.slice(-2), [
        '%{http_connect}:%{http_code}',
        'https://api.anthropic.com/',
      ]);
      return { stdout: '404' };
    });
    assert.equal(checked[0].status, 'reachable');
    assert.equal(checked[0].http, 404);
    const failed = await operate(root, [rows[0]], 'check', async () => {
      throw Object.assign(new Error('private'), { code: 60 });
    });
    assert.equal(failed[0].stage, 'certificate');
    assert.ok(!JSON.stringify(failed).includes('private'));
  },
);

test('local console requires authorization, a same-origin action and a known employee; preview cannot operate', async (t) => {
  const calls = [];
  for (const readOnly of [true, false]) {
    const { server, url } = await startAdmin(
      preview(rows),
      readOnly
        ? undefined
        : async (...args) => {
            calls.push(args);
            return [{ status: 'healthy' }];
          },
    );
    t.after(() => server.close());
    assert.equal(server.address().address, '127.0.0.1');
    const { origin, hash } = new URL(url);
    const headers = { authorization: `Bearer ${hash.slice(1)}`, origin };
    assert.equal((await fetch(origin + '/list')).status, 403);
    const list = await (await fetch(origin + '/list', { headers })).json();
    assert.equal(list.preview, readOnly);
    assert.equal(list.rows.length, 2);
    assert.ok(!JSON.stringify(list).includes('proxy.example.com'));
    const post = async (path, from = origin) =>
      (await fetch(origin + path, { method: 'POST', headers: { ...headers, origin: from } }))
        .status;
    assert.equal(await post('/apply/alice', 'https://other.invalid'), 403);
    assert.equal(await post('/apply/unknown'), readOnly ? 403 : 404);
    assert.equal(await post('/apply/alice'), readOnly ? 403 : 200);
  }
  assert.deepEqual(calls, [['alice', 'apply']]);
});
