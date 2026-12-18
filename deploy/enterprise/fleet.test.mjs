import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { reportNode, reportingEndpoint, startReceiver } from './fleet-reporting.mjs';
import { initNode, openFleet, signHeartbeat, signReport } from './fleet-store.mjs';
import { sampleNode, startFleet } from './fleet.mjs';

// Each test closes its databases and servers in its own after hooks; directories are removed once every
// test is done. Windows refuses to remove an open file, and a hook that throws skips the hooks after it.
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { force: true, recursive: true })));
const tempDir = (prefix) => {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
};

function fixtures() {
  const root = tempDir('cctun-fleet-');
  const first = join(root, 'first'),
    second = join(root, 'second'),
    dir = join(root, 'provider');
  const key = initNode(first, 'northwind', 'east-01');
  const other = initNode(second, 'cedar', 'east-01');
  const store = openFleet(dir);
  store.register('northwind', 'east-01', key);
  store.register('cedar', 'east-01', other);
  return { store, dir, first, second, key, other };
}
const metrics = {
  workspaces: 2,
  sampled: 1,
  cores: 8,
  allocatedCpu: 2,
  totalMiB: 16384,
  allocatedMiB: 6144,
};

test('node exports only aggregate counts and capacity, including when collection fails', async () => {
  const file = new URL('workspaces.example.json', import.meta.url);
  const sample = (collect) => sampleNode(file, '/srv/example', collect);
  const result = await sample(
    async (_root, rows) => new Map([[rows[0].id, { secret: 'redacted' }]]),
  );
  assert.deepEqual(result, { ...metrics, cores: result.cores, totalMiB: result.totalMiB });
  assert.equal(
    (
      await sample(async () => {
        throw new Error('error');
      })
    ).sampled,
    null,
  );
  assert.equal((await sample(async () => new Map())).sampled, 0);
});

test('node capacity counts only local workspaces and tolerates ones awaiting proxy credentials', async () => {
  const dir = tempDir('cctun-fleet-sample-');
  const data = JSON.parse(readFileSync(new URL('workspaces.example.json', import.meta.url)));
  data.networks.pending = {};
  data.employees.push(
    { id: 'carol', port: 18003, network: 'office', mode: 'terminal', server: 'node-2', cpus: 2 },
    { id: 'dave', port: 18004, network: 'pending', mode: 'terminal' },
  );
  const file = join(dir, 'team.json');
  writeFileSync(file, JSON.stringify(data));
  const result = await sampleNode(file, dir, async (_root, rows) => {
    assert.deepEqual(
      rows.map((row) => row.id),
      ['alice', 'bob', 'dave'],
    );
    return new Map();
  });
  assert.equal(result.workspaces, 3);
  assert.equal(result.allocatedCpu, 3);
  assert.equal(result.allocatedMiB, 8192);
});

test('signed summaries bind a pinned key to one tenant and node and reject altered reports', (t) => {
  const { store, first, key, other } = fixtures();
  t.after(() => store.close());
  assert.throws(() => initNode(first, 'other', 'east-01'));
  assert.throws(() => store.register('other', 'ab', key));
  assert.throws(() => store.register('northwind', 'east-01', other));
  const good = signReport(first, metrics);
  for (const change of [
    { tenant: 'cedar' },
    { node: 'east-02' },
    { workspaces: 4 },
    { employee: 'alice' },
    { sampled: 3 },
  ]) {
    assert.throws(() => store.ingest({ ...good, data: { ...good.data, ...change } }));
  }
  assert.throws(() => store.ingest({ ...good, extra: 'secret' }));
  assert.throws(() => signReport(first, { ...metrics, prompt: 'secret' }));
  assert.equal(
    store.list().every((r) => r.metrics === null),
    true,
  );
  store.ingest(JSON.parse(JSON.stringify(good)));
  assert.deepEqual(store.list('northwind')[0].metrics, good.data);
  assert.equal(store.list('cedar')[0].metrics, null);
  assert.equal(JSON.stringify(store.list()).includes(key), false);
});

test('newest summary survives restart, stale imports and revocation', (t) => {
  const { dir, store, first, second } = fixtures();
  const now = Date.now();
  const signed = (delta) => signReport(first, metrics, now + delta);
  store.ingest(signed(0), now);
  store.ingest(signReport(second, metrics, now), now);
  store.close();
  const db = openFleet(dir);
  t.after(() => db.close());
  for (const delta of [-86400001, 60001, -1, 0]) assert.throws(() => db.ingest(signed(delta), now));
  db.ingest(signed(1), now);
  assert.equal(db.list('northwind')[0].metrics.at, now + 1);
  db.revoke('northwind', 'east-01');
  assert.throws(() => db.ingest(signed(2), now));
  assert.equal(db.list('northwind')[0].metrics, null);
  assert.equal(db.list('cedar')[0].metrics.at, now);
});

test('read-only provider view keeps its tenant scope on the server', async (t) => {
  const { store, first, second } = fixtures();
  store.ingest(signReport(first, metrics));
  store.ingest(signReport(second, metrics));
  await assert.rejects(startFleet(store, 'nonexistent'), /Unknown tenant/);
  const { server, url } = await startFleet(store, 'cedar');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const [base, token] = url.split('#');
  const headers = { authorization: 'Bearer ' + token };
  assert.equal((await fetch(base + 'nodes')).status, 401);
  assert.equal((await fetch(base + 'nodes?tenant=northwind', { headers })).status, 404);
  assert.equal((await fetch(base + 'nodes', { method: 'POST', headers })).status, 403);
  const res = await fetch(base + 'nodes', { headers });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const result = await res.json();
  assert.deepEqual(
    result.rows.map((row) => row.tenant),
    ['cedar'],
  );
  assert.doesNotMatch(JSON.stringify(result), /northwind|public_key|signature/);
});

test('CLI registers, exports, imports and revokes one node without touching customer data', (t) => {
  const root = tempDir('cctun-fleet-cli-');
  const dir = join(root, 'provider'),
    node = join(root, 'node'),
    report = join(root, 'report.json');
  const file = join(root, 'team.json');
  writeFileSync(
    file,
    JSON.stringify({ domain: 'tenant.example.com', networks: { direct: {} }, employees: [] }),
  );
  const run = (...args) =>
    execFileSync(process.execPath, ['deploy/enterprise/fleet.mjs', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const key = run('init-node', node, 'cedar', 'east-01');
  run('register', dir, 'cedar', 'east-01', key);
  run('export', node, file, report);
  assert.doesNotMatch(readFileSync(report, 'utf8'), /tenant\.example|direct|PRIVATE KEY/);
  run('import', dir, report);
  assert.throws(() => run('import', dir, report), /duplicate/);
  run('revoke', dir, 'cedar', 'east-01');
  assert.throws(() => run('import', dir, report), /No active registration/);
  const db = openFleet(dir);
  t.after(() => db.close());
  assert.deepEqual(db.list(), [
    { tenant: 'cedar', node: 'east-01', revoked: true, metrics: null, lastPushAt: null },
  ]);
});

test('upgrade retains legacy files and only fresh, distinct, signed heartbeats update the receipt time', (t) => {
  const { dir, store, first } = fixtures();
  const now = Date.now();
  const file = signReport(first, metrics, now - 300000);
  store.ingest(file, now);
  store.close();
  const old = new DatabaseSync(join(dir, 'fleet.console.sqlite'));
  old.exec(
    'ALTER TABLE nodes DROP COLUMN last_push_at; DROP TABLE customers; DROP TABLE fleet_events',
  );
  old.close();
  const db = openFleet(dir);
  t.after(() => db.close());
  assert.deepEqual(
    db.customers().map((c) => [c.tenant, c.revision, c.seats, c.expires]),
    [
      ['cedar', 0, null, null],
      ['northwind', 0, null, null],
    ],
  );
  assert.deepEqual(db.events(), []);
  const row = () => db.list('northwind')[0];
  assert.deepEqual(row().metrics, file.data);
  assert.equal(row().lastPushAt, null);
  const heartbeat = signHeartbeat(first, metrics, now - 1000);
  assert.throws(() => db.ingest(heartbeat, now), /format/);
  assert.throws(() => db.receive(signReport(first, metrics, now), now), /format/);
  for (const delta of [-90001, 60001])
    assert.throws(() => db.receive(signHeartbeat(first, metrics, now + delta), now), /time window/);
  db.receive(heartbeat, now);
  assert.throws(() => db.receive(heartbeat, now + 5000), /duplicate/);
  db.ingest(signReport(first, metrics, now + 10000), now + 10000);
  assert.equal(row().lastPushAt, now);
  assert.equal(row().metrics.at, now + 10000);
  const reader = openFleet(dir);
  t.after(() => reader.close());
  assert.equal(reader.list('northwind')[0].lastPushAt, now);
  db.revoke('northwind', 'east-01');
  assert.equal(reader.list('northwind')[0].lastPushAt, null);
});

test('separate receiver accepts a CLI push and never returns node data or changes revoked records', async (t) => {
  const { store, first, dir } = fixtures();
  const { server, origin } = await startReceiver(store);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const reader = openFleet(dir);
  t.after(() => reader.close());
  const post = async (body, type = 'application/json') => {
    const res = await fetch(origin + '/v1/heartbeat', {
      method: 'POST',
      headers: { 'content-type': type },
      body,
    });
    assert.equal(await res.text(), '');
    return res.status;
  };
  assert.equal((await fetch(origin + '/nodes')).status, 404);
  assert.equal(await post('invalid'), 400);
  assert.equal(await post(' '.repeat(4097)), 413);
  assert.equal(await post('{}', 'text/plain'), 415);
  assert.equal(await post(JSON.stringify(signReport(first, metrics))), 403);
  const heartbeat = signHeartbeat(first, metrics);
  assert.equal(
    await post(JSON.stringify({ ...heartbeat, data: { ...heartbeat.data, tenant: 'cedar' } })),
    403,
  );
  assert.equal(
    await post(JSON.stringify({ ...heartbeat, data: { ...heartbeat.data, employee: 'alice' } })),
    400,
  );
  assert.equal(await post(JSON.stringify(heartbeat)), 204);
  assert.equal(await post(JSON.stringify(heartbeat)), 403);
  assert.equal(reader.list('cedar')[0].lastPushAt, null);
  const file = join(dir, 'team.json');
  writeFileSync(
    file,
    JSON.stringify({ domain: 'customer.example.com', networks: { direct: {} }, employees: [] }),
  );
  const { stdout } = await promisify(execFile)(process.execPath, [
    'deploy/enterprise/fleet.mjs',
    'push',
    first,
    file,
    origin,
  ]);
  assert.match(stdout, /Report accepted/);
  const row = reader.list('northwind')[0];
  assert.ok(row.lastPushAt >= heartbeat.data.at);
  assert.equal(row.metrics.workspaces, 0);
  assert.doesNotMatch(JSON.stringify(row), /customer.example|direct|signature|PRIVATE KEY/);
  reader.revoke('northwind', 'east-01');
  await assert.rejects(
    reportNode({ dir: first, origin, sample: async () => metrics, repeat: true }),
    /rejected \(403\)/,
  );
  assert.equal(reader.list('northwind')[0].metrics, null);
});

test('reporter retries temporary failures with new samples, resets backoff and stops on cancellation', async (t) => {
  const { store, first } = fixtures();
  t.after(() => store.close());
  const responses = [503, 429, 204, 503];
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body).data.workspaces);
    res.writeHead(responses.shift()).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const delays = [];
  const controller = new AbortController();
  let n = 0;
  await reportNode({
    dir: first,
    origin: `http://127.0.0.1:${server.address().port}`,
    repeat: true,
    signal: controller.signal,
    log: () => {},
    sample: async () => ({ ...metrics, workspaces: ++n }),
    sleep: async (ms) => {
      delays.push(ms);
      if (!responses.length) controller.abort();
    },
  });
  assert.deepEqual(delays, [5000, 10000, 60000, 5000]);
  assert.deepEqual(requests, [1, 2, 3, 4]);
});

test('reporting requires an explicit origin, secure outside loopback, and refuses redirects', async (t) => {
  for (const origin of [
    'http://customer.example',
    'https://user@customer.example',
    'https://customer.example/a',
    'https://customer.example?token=abcd',
    'https://customer.example/#fragment',
  ])
    assert.throws(() => reportingEndpoint(origin));
  assert.equal(reportingEndpoint('https://customer.example/').pathname, '/v1/heartbeat');
  const { store, first } = fixtures();
  t.after(() => store.close());
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    res.writeHead(307, { location: '/other' }).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await assert.rejects(
    reportNode({
      dir: first,
      origin: `http://127.0.0.1:${server.address().port}`,
      sample: async () => metrics,
    }),
    /307/,
  );
  assert.deepEqual(paths, ['/v1/heartbeat']);
});
