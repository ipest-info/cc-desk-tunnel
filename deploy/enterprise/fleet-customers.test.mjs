import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { customerSummary, serviceDate } from './fleet-customers.mjs';
import { initNode, openFleet, signHeartbeat } from './fleet-store.mjs';
import { startFleet } from './fleet.mjs';

// Each test closes its databases and servers in its own after hooks; directories are removed once every
// test is done. Windows refuses to remove an open file, and a hook that throws skips the hooks after it.
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { force: true, recursive: true })));
const tempDir = (prefix) => {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
};

const profile = {
  tenant: 'sample',
  name: '示例公司',
  contact: '林主管',
  seats: 12,
  expires: '2027-01-01',
  revision: null,
};
function setup() {
  const root = tempDir('fleet-customers-');
  const dir = join(root, 'operator'),
    node = join(root, 'node');
  const key = initNode(node, 'sample', 'east');
  return { dir, key, node };
}
test('service dates are inclusive in China and use an exact fourteen-day renewal window', () => {
  const midnight = Date.parse('2027-01-01T16:00:00Z');
  assert.equal(serviceDate(midnight - 1), '2027-01-01');
  const status = (now) => customerSummary([profile], [], now)[0].status;
  assert.equal(status(midnight), 'expired');
  assert.equal(status(midnight - 1), 'due');
  assert.equal(status(midnight - 15 * 86400000), 'due');
  assert.equal(status(midnight - 15 * 86400000 - 1), 'active');
  assert.equal(customerSummary([{ ...profile, expires: null }], [], midnight)[0].status, 'unset');
});
test('seat totals exclude revoked and stale reports, flag gaps and keep tenant counts separate', () => {
  const now = Date.now();
  const rows = [
    ['sample', 1, 9],
    ['sample', 900000, 5],
    ['sample', 900001, 4],
    ['sample', null, 0],
    ['sample', 0, 2, true],
    ['other', 0, 60],
  ].map(([tenant, age, workspaces, revoked = false]) => ({
    tenant,
    revoked,
    metrics: age === null ? null : { at: now - age, workspaces },
  }));
  const [a, b] = customerSummary([profile, { ...profile, tenant: 'other', seats: 60 }], rows, now);
  assert.deepEqual([a.nodes, a.missing, a.used, a.over], [4, 2, 14, true]);
  assert.deepEqual([b.nodes, b.missing, b.used, b.over], [1, 0, 60, false]);
});
test('legacy registrations, validation, competing edits and history survive restart', (t) => {
  const { dir, key } = setup();
  const store = openFleet(dir);
  store.register('sample', 'east', key);
  assert.equal(store.customers()[0].revision, 0);
  assert.throws(() => store.saveCustomer(profile), /duplicate/);
  const first = { ...profile, revision: 0 };
  for (const change of [
    { seats: 0 },
    { seats: 1.5 },
    { expires: '2027-02-29' },
    { contact: '\n' },
    { unknown: 'extra' },
  ])
    assert.throws(() => store.saveCustomer({ ...first, ...change }));
  store.saveCustomer(first);
  const editor = openFleet(dir);
  t.after(() => editor.close());
  store.saveCustomer({ ...profile, revision: 1, seats: 29 });
  assert.throws(() => editor.saveCustomer({ ...profile, revision: 1, seats: 18 }), /stale/);
  assert.throws(() => editor.register('unregistered', 'east', key, 'console'), /missing/);
  assert.throws(() => store.register('other', 'east', key), /duplicate/);
  store.close();
  const db = openFleet(dir);
  t.after(() => db.close());
  assert.equal(db.customers().length, 1);
  assert.equal(db.customers()[0].seats, 29);
  assert.deepEqual(
    db.events().map((e) => e.action),
    ['edit', 'create', 'register'],
  );
  assert.ok(!JSON.stringify(db.events()).includes(key));
  assert.ok(!JSON.stringify(db.events()).includes(profile.contact));
});
test('management writes only from the authenticated local console, read-only view omits private profiles', async (t) => {
  const { dir, key, node } = setup();
  const store = openFleet(dir);
  await assert.rejects(startFleet(store, 'sample', true), /Unknown tenant/);
  const start = async (db, manage) => {
    const { server, url } = await startFleet(db, undefined, manage);
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const { origin, hash } = new URL(url);
    return (route, body, headers = {}) =>
      fetch(origin + route, {
        method: body ? 'POST' : 'GET',
        headers: {
          origin,
          authorization: 'Bearer ' + hash.slice(1),
          'content-type': 'application/json',
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
  };
  const manage = await start(store, true);
  const view = await start(openFleet(dir), false);
  assert.equal((await manage('/customer', profile, { origin: 'null' })).status, 403);
  assert.equal((await manage('/customer', profile, { authorization: '' })).status, 401);
  assert.equal((await view('/customer', profile)).status, 403);
  assert.equal((await manage('/customer', profile)).status, 200);
  assert.equal((await manage('/customer', profile)).status, 409);
  const input = { tenant: 'sample', node: 'east', key };
  assert.equal((await manage('/registration', { ...input, key: 'invalid' })).status, 409);
  assert.equal((await manage('/registration', input)).status, 200);
  store.receive(
    signHeartbeat(node, {
      workspaces: 13,
      sampled: 13,
      cores: 16,
      totalMiB: 32768,
      allocatedCpu: 13,
      allocatedMiB: 20000,
    }),
  );
  const data = await (await manage('/nodes')).json();
  assert.equal(data.customers[0].over, true);
  assert.equal(data.customers[0].contact, profile.contact);
  assert.ok(!JSON.stringify(data).includes(key));
  const readonly = await (await view('/nodes')).json();
  assert.equal(readonly.manage, false);
  assert.equal(readonly.customers, undefined);
  assert.equal(readonly.events, undefined);
  assert.equal((await view('/revoke', input)).status, 403);
  assert.equal((await manage('/revoke', { tenant: 'sample', node: 'east' })).status, 200);
  assert.equal(store.events()[0].action, 'revoke');
  assert.equal(store.list()[0].metrics, null);
});
