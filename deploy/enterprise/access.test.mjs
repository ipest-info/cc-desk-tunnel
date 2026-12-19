import { memoryDatabase } from './postgres.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess } from './access.mjs';
import { saveProxy } from './proxy-auth.mjs';
import { plan } from './runtime.mjs';
import { createTeam } from './team.mjs';
import { startAdmin } from './admin.mjs';

const password = 'example-password-for-testing';
const credentials = (name) => ({ name, password });
function fixture(t, demo = false) {
  const root = mkdtempSync(join(tmpdir(), 'cctun-console-'));
  const file = join(root, 'team.json');
  copyFileSync(new URL('workspaces.example.json', import.meta.url), file);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (!demo)
    for (const row of plan(JSON.parse(readFileSync(file))))
      saveProxy(root, row, { username: 'user', password: 'pass' });
  return createTeam({ file, root, demo, run: async () => [{ status: 'healthy' }] });
}
async function serve(t, team, database) {
  const { server, url } = await startAdmin(team.list().rows, team.execute, team, { database });
  const { origin, hash } = new URL(url);
  t.after(() => {
    if (server.listening) server.close();
  });
  const api = async (path, token, body, status = 200) => {
    const res = await fetch(origin + path, {
      method: ['/list', '/monitor'].includes(path) ? 'GET' : 'POST',
      headers: {
        origin,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'if-match': team.list().version,
      },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, status, path);
    return res.json();
  };
  return { api, fragment: hash.slice(1), server };
}
test('one-time setup persists accounts and audit across console restarts but never sessions', async (t) => {
  const team = fixture(t);
  const database = await memoryDatabase();
  t.after(() => database.close());
  const { api, fragment, server } = await serve(t, team, database);
  const setup = fragment.split('=')[1];
  await api('/list', setup, undefined, 401);
  const { token } = await api('/setup', setup, credentials('manager'));
  await api('/setup', setup, credentials('another'), 401);
  await api('/accounts', token, { kind: 'disable', name: 'manager' }, 400);
  const { code } = await api('/accounts', token, {
    kind: 'invite',
    name: 'reviewer',
    role: 'auditor',
  });
  await api('/edit', token, {
    kind: 'add',
    employee: { id: 'new-env', port: 18222, mode: 'terminal' },
    network: {
      proxy: 'https://example.invalid:8001',
      auth: { username: 'demo-user', password: 'test-only' },
    },
  });
  await api('/apply/alice', token);
  await new Promise((resolve) => server.close(resolve));
  const next = await serve(t, team, database);
  assert.equal(next.fragment, '');
  await next.api('/list', token, undefined, 401);
  await next.api('/login', '', { name: 'manager', password: 'wrong-password' }, 401);
  const session = await next.api('/login', '', credentials('manager'));
  const result = await next.api('/list', session.token);
  assert.deepEqual(
    result.accounts.map((a) => a.name),
    ['manager', 'reviewer'],
  );
  assert.deepEqual(
    result.events.map((e) => e.action),
    ['login', 'login', 'apply', 'add', 'invite', 'disable', 'setup', 'setup'],
  );
  assert.equal(result.events[2].actor, 'manager');
  assert.equal(result.events[2].role, 'admin');
  assert.equal(result.events[2].id, 'alice');
  assert.equal(result.events[2].status, 'healthy');
  const persisted = JSON.stringify((await database.query('SELECT * FROM cctun_accounts')).rows);
  for (const value of [
    setup,
    token,
    code,
    password,
    'demo-user',
    'test-only',
    'example.invalid',
    'proxy.example.com',
  ]) {
    assert.ok(!JSON.stringify(result).includes(value));
    assert.ok(!persisted.includes(value));
  }
  await next.api('/logout', session.token);
  await next.api('/list', session.token, undefined, 401);
});

test('server enforces employee and audit scopes, single-use invites, disable and restore', async (t) => {
  const team = fixture(t, true);
  const { fragment: admin, api } = await serve(t, team);
  const invite = { kind: 'invite', role: 'employee', name: 'member', workspace: 'alice' };
  const { code } = await api('/accounts', admin, invite);
  await api('/accounts', admin, { ...invite, name: 'another' }, 400);
  await api('/accounts', admin, { ...invite, name: 'another', workspace: 'missing' }, 400);
  await api('/activate', code, { ...credentials('member'), role: 'admin', workspace: 'bob' }, 401);
  const { token } = await api('/activate', code, credentials('member'));
  await api('/activate', code, credentials('member'), 401);
  const personal = await api('/list', token);
  assert.deepEqual(Object.keys(personal).sort(), ['actor', 'demo', 'rows']);
  assert.deepEqual(
    personal.rows.map((r) => r.id),
    ['alice'],
  );
  assert.ok(
    !/bob|18001|office|demo-admin|proxy.example.com|proxyCount/.test(JSON.stringify(personal)),
  );
  assert.deepEqual(await api('/status/alice', token), { status: 'healthy', changed: false });
  await api('/status/bob', token, undefined, 403);
  const invitation = await api('/accounts', admin, {
    kind: 'invite',
    role: 'auditor',
    name: 'reviewer',
  });
  const auditor = await api('/activate', invitation.code, credentials('reviewer'));
  const list = await api('/list', auditor.token);
  assert.equal(list.rows.length, 2);
  assert.equal(list.accounts, undefined);
  assert.ok(list.events.some((e) => e.actor === 'member' && e.status === 'denied'));
  await api('/status/bob', auditor.token);
  for (const session of [token, auditor.token]) {
    for (const op of ['stop', 'enable', 'check', 'apply', 'sync'])
      await api('/' + op + '/alice', session, undefined, 403);
    await api('/edit', session, {}, 403);
    await api('/remove', session, { id: 'alice', confirm: 'alice' }, 403);
    await api('/proxy-count', session, { reuseFrom: 'alice' }, 403);
    await api('/accounts', session, invite, 403);
  }
  const other = await api('/login', '', credentials('member'));
  await api('/accounts', admin, { kind: 'disable', name: 'member' });
  await api('/list', token, undefined, 401);
  await api('/login', '', credentials('member'), 401);
  await api('/accounts', admin, { kind: 'restore', name: 'member' });
  await api('/list', other.token, undefined, 401);
  await api('/login', '', credentials('member'));
  assert.deepEqual(readdirSync(join(team.file, '..')), ['team.json']);
});

test('expired and superseded invitations, concurrent activation, session expiry and audit limit', async (t) => {
  let time = Date.now();
  const team = fixture(t, true);
  const store = await createAccess(team, () => time);
  t.after(() => store.close());
  const actor = await store.identify(store.fragment);
  const name = 'alice';
  const first = await store.manage(actor, {
    kind: 'invite',
    role: 'employee',
    name,
    workspace: name,
  });
  const second = await store.manage(actor, { kind: 'reissue', name });
  const activate = (code) => store.authenticate('activate', credentials(name), code);
  await assert.rejects(activate(first.code), /credentials/);
  time += 24 * 3600000;
  assert.equal(await store.identify(store.fragment), undefined);
  assert.equal((await store.accounts()).find((a) => a.name === name).status, 'expired');
  await assert.rejects(activate(second.code), /credentials/);
  const { code } = await store.manage(actor, { kind: 'reissue', name });
  const attempts = await Promise.allSettled([activate(code), activate(code)]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  for (let i = 0; i < 105; i++) await store.record(actor, 'check', 'alice', 'reachable');
  assert.equal((await store.events()).length, 100);
});

test('budget controls are admin-only and employees cannot read team or host usage', async (t) => {
  const team = fixture(t, true);
  const { api, fragment: admin } = await serve(t, team);
  const account = async (name, role, workspace) => {
    const { code } = await api('/accounts', admin, { kind: 'invite', role, name, workspace });
    return (await api('/activate', code, credentials(name))).token;
  };
  const employee = await account('bob-user', 'employee', 'bob');
  const auditor = await account('reader', 'auditor');
  const own = await api('/monitor', employee);
  assert.deepEqual(Object.keys(own).sort(), ['at', 'items', 'month']);
  assert.deepEqual(
    own.items.map((item) => item.id),
    ['bob'],
  );
  assert.ok(!JSON.stringify(own).includes('alice'));
  assert.equal(own.items[0].live, undefined);
  const teamView = await api('/monitor', auditor);
  assert.equal(teamView.host.seats, 5);
  assert.equal(teamView.items.length, 2);
  const change = { id: 'bob', revision: own.items[0].budget.revision, cents: 8000 };
  for (const token of [employee, auditor]) await api('/budget', token, change, 403);
  for (const cents of [-1, 0, 0.4, 100000001, '100'])
    await api('/budget', admin, { ...change, cents }, 400);
  await api('/budget', admin, change);
  await api('/budget', admin, change, 409);
  assert.equal((await api('/monitor', employee)).items[0].alert, 'over');
  await api('/accounts', admin, { kind: 'disable', name: 'bob-user' });
  await api('/monitor', employee, undefined, 401);
});

test('employee activation before grants, multiple environments, secret access and revocation', async (t) => {
  const team = fixture(t, true);
  const { fragment: admin, api } = await serve(t, team);
  const { code } = await api('/accounts', admin, {
    kind: 'invite',
    name: 'staff',
    role: 'employee',
  });
  const { token } = await api('/activate', code, credentials('staff'));
  assert.deepEqual((await api('/list', token)).rows, []);
  await api('/credentials/alice', token, undefined, 403);
  await api('/servers', token, { kind: 'publicKey' }, 403);
  const grant = (workspaces) =>
    api('/accounts', admin, { kind: 'grant', name: 'staff', workspaces });
  await grant(['alice', 'bob']);
  await api('/list', token, undefined, 401);
  const login = async () => (await api('/login', '', credentials('staff'))).token;
  const next = await login();
  assert.equal((await api('/list', next)).rows.length, 2);
  assert.equal((await api('/credentials/alice', next)).token, 'DEMO-ONLY');
  await grant(['bob']);
  await api('/credentials/alice', next, undefined, 401);
  const current = await login();
  await api('/credentials/alice', current, undefined, 403);
  assert.deepEqual(
    (await api('/monitor', current)).items.map((r) => r.id),
    ['bob'],
  );
  assert.equal((await api('/status/alice', admin)).status, 'disabled');
  assert.ok(!JSON.stringify(await api('/list', admin)).includes('DEMO-ONLY'));
});

test('deleting a workspace clears its budget and grants, expires sessions and keeps audit history', async (t) => {
  const team = fixture(t, true);
  const db = await memoryDatabase();
  t.after(() => db.close());
  const { api, fragment: admin } = await serve(t, team, db);
  const { code } = await api('/accounts', admin, {
    kind: 'invite',
    role: 'employee',
    name: 'member',
    workspaces: ['alice', 'bob'],
  });
  const { token } = await api('/activate', code, credentials('member'));
  const remove = { id: 'bob', confirm: 'bob' };
  await api('/remove', admin, remove, 400);
  await api('/stop/bob', admin);
  await api('/remove', admin, { ...remove, confirm: 'alice' }, 400);
  assert.equal((await api('/list', token)).rows.length, 2);
  const result = await api('/remove', admin, remove);
  assert.deepEqual(result.accounts.find((a) => a.name === 'member').workspaces, ['alice']);
  assert.ok(
    result.events.some((e) => e.action === 'remove' && e.id === 'bob' && e.status === 'saved'),
  );
  assert.equal((await db.query('SELECT * FROM cctun_budgets')).rows.length, 0);
  await api('/list', token, undefined, 401);
  await api('/edit', admin, {
    kind: 'add',
    employee: { id: 'bob', port: 18002, mode: 'api-key' },
    network: { reuseFrom: 'alice' },
  });
  const next = await api('/login', '', credentials('member'));
  assert.deepEqual(
    (await api('/list', next.token)).rows.map((row) => row.id),
    ['alice'],
  );
});

test('password guessing is limited per account and address without locking out others', async (t) => {
  const team = fixture(t, true);
  let time = Date.now();
  const store = await createAccess(team, () => time);
  t.after(() => store.close());
  const actor = await store.identify(store.fragment);
  const { code } = await store.manage(actor, { kind: 'invite', role: 'auditor', name: 'reader' });
  await store.authenticate('activate', credentials('reader'), code, '10.0.0.9');
  const login = (name, source, secret = password) =>
    store.authenticate('login', { name, password: secret }, '', source);
  const wrong = 'not-the-right-password';
  // Successful logins never consume the budget.
  for (let i = 0; i < 40; i++) assert.match(await login('reader', '10.0.0.9'), /^[a-f0-9]{64}$/);
  // Guessing one account's password pauses that account from that address only.
  for (let i = 0; i < 10; i++)
    await assert.rejects(login('reader', '10.0.0.66', wrong), /credentials/);
  await assert.rejects(login('reader', '10.0.0.66'), /limited/);
  assert.ok(await login('reader', '10.0.0.9'));
  // A flood of bogus names from one address pauses that address, not everyone else.
  for (let i = 0; i < 50; i++)
    await assert.rejects(login(`guess-${i}`, '10.0.0.77'), /credentials/);
  await assert.rejects(login('reader', '10.0.0.77'), /limited/);
  assert.ok(await login('reader', '10.0.0.9'));
  const denied = (await store.events()).filter((event) => event.status === 'denied');
  assert.equal(denied.length, 52);
  assert.ok(denied.some((event) => event.id === 'reader · 暂停 15 分钟'));
  time += 15 * 60000 + 1;
  assert.ok(await login('reader', '10.0.0.66'));
});

test('rejected account and budget changes are audited as failed', async (t) => {
  const team = fixture(t, true);
  const { api, fragment: admin } = await serve(t, team);
  await api('/accounts', admin, { kind: 'disable', name: 'nobody' }, 400);
  await api('/accounts', admin, { kind: 'grant', name: '<script>', workspaces: [] }, 400);
  await api('/budget', admin, { id: 'alice', cents: 100, revision: 0 }, 400);
  const { events } = await api('/list', admin);
  const failed = events
    .filter((event) => event.status === 'failed')
    .map(({ action, id }) => [action, id]);
  assert.deepEqual(failed.sort(), [
    ['budget', 'alice'],
    ['disable', 'nobody'],
    ['grant', '—'],
  ]);
});

test('status checks never wait for a running change and shutdown waits for it', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cctun-console-'));
  const file = join(root, 'team.json');
  copyFileSync(new URL('workspaces.example.json', import.meta.url), file);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const row of plan(JSON.parse(readFileSync(file))))
    saveProxy(root, row, { username: 'user', password: 'pass' });
  let started, release;
  const begun = new Promise((resolve) => (started = resolve));
  const gate = new Promise((resolve) => (release = resolve));
  const run = async (_root, _rows, op) => {
    if (op === 'apply') {
      started();
      await gate;
    }
    return [{ status: 'healthy' }];
  };
  const team = createTeam({ file, root, run });
  const database = await memoryDatabase();
  t.after(() => database.close());
  const { api, fragment, server } = await serve(t, team, database);
  const { token } = await api('/setup', fragment.split('=')[1], credentials('manager'));
  const applying = api('/apply/alice', token);
  await begun;
  assert.equal((await api('/status/bob', token)).status, 'healthy');
  assert.deepEqual(await api('/stop/bob', token, undefined, 409), { error: 'busy' });
  let drained = false;
  const draining = server.drain().then(() => (drained = true));
  assert.deepEqual(await api('/status/bob', token, undefined, 503), { error: 'closing' });
  assert.equal(drained, false);
  release();
  assert.equal((await applying).status, 'healthy');
  await draining;
  assert.equal(drained, true);
});
