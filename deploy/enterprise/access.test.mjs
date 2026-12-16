import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, rmSync, statSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess } from './access.mjs';
import { createTeam } from './team.mjs';
import { startAdmin } from './admin.mjs';

const password = 'example-password-for-testing';
const credentials = (name) => ({ name, password });
function fixture(t, demo = false) {
  const root = mkdtempSync(join(tmpdir(), 'ccdt-console-'));
  const file = join(root, 'team.json');
  copyFileSync(new URL('workspaces.example.json', import.meta.url), file);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return createTeam({ file, root, demo, run: async () => [{ status: 'healthy' }] });
}
async function serve(t, team) {
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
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
  const { api, fragment, server } = await serve(t, team);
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
    kind: 'network',
    create: true,
    id: 'new-net',
    network: { proxy: 'https://example.invalid:8001' },
  });
  await api('/apply/alice', token);
  await new Promise((resolve) => server.close(resolve));
  const next = await serve(t, team);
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
    ['login', 'login', 'apply', 'network', 'invite', 'setup', 'setup'],
  );
  assert.equal(result.events[2].actor, 'manager');
  assert.equal(result.events[2].role, 'admin');
  assert.equal(result.events[2].id, 'alice');
  assert.equal(result.events[2].status, 'healthy');
  const path = team.file + '.console.sqlite';
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const value of [setup, token, code, password, 'example.invalid', 'proxy.example.com']) {
    assert.ok(!JSON.stringify(result).includes(value));
    assert.ok(!readFileSync(path).includes(value));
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
  assert.ok(!/bob|18001|office|demo-admin|proxy.example.com/.test(JSON.stringify(personal)));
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
  const store = createAccess(team, () => time);
  t.after(() => store.close());
  const actor = store.identify(store.fragment);
  const name = 'alice';
  const first = store.manage(actor, { kind: 'invite', role: 'employee', name, workspace: name });
  const second = store.manage(actor, { kind: 'reissue', name });
  const activate = (code) => store.authenticate('activate', credentials(name), code);
  await assert.rejects(activate(first.code), /credentials/);
  time += 24 * 3600000;
  assert.equal(store.identify(store.fragment), undefined);
  assert.equal(store.accounts().find((a) => a.name === name).status, 'expired');
  await assert.rejects(activate(second.code), /credentials/);
  const { code } = store.manage(actor, { kind: 'reissue', name });
  const attempts = await Promise.allSettled([activate(code), activate(code)]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  for (let i = 0; i < 105; i++) store.record(actor, 'check', 'alice', 'reachable');
  assert.equal(store.events().length, 100);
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
