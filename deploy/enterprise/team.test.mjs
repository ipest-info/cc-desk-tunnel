import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startAdmin } from './admin.mjs';
import { createTeam, TeamError } from './team.mjs';
import { compose, operate, plan } from './workspaces.mjs';

const example = new URL('workspaces.example.json', import.meta.url);
const read = (file) => readFileSync(file, 'utf8');
const carol = { id: 'carol', port: 18003, network: 'office', mode: 'terminal' };
const add = { kind: 'add', employee: carol };
const problem = (code) => (e) => e instanceof TeamError && e.message === code;
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'ccdt-team-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'team.json');
  copyFileSync(example, file);
  return { file, root };
}

test('editable manifest persists validated public changes and rejects stale editors', async (t) => {
  const config = setup(t);
  const team = createTeam(config);
  const other = createTeam(config);
  const initial = team.list();
  const saved = await team.update(initial.version, add);
  assert.equal(saved.rows[2].cpus, 1);
  if (process.platform !== 'win32') assert.equal(statSync(config.file).mode & 0o777, 0o600);
  await assert.rejects(() => other.update(initial.version, add), problem('stale'));
  await assert.rejects(other.execute('alice', 'stop', initial.version), problem('stale'));
  assert.deepEqual(other.list().rows, saved.rows);
  const invalid = async (change, code) =>
    await assert.rejects(() => team.update(saved.version, change), problem(code));
  await invalid(add, 'duplicate');
  await invalid({ kind: 'add', employee: { ...carol, id: 'dana' } }, 'port');
  for (const [patch, code] of [
    [{ mode: 'api-key' }, 'immutable'],
    [{ port: 20000 }, 'immutable'],
    [{ network: 'missing' }, 'invalid'],
    [{ cpus: 99 }, 'invalid'],
    [{ token: 'secret' }, 'invalid'],
  ]) {
    await invalid({ kind: 'edit', employee: { ...carol, ...patch } }, code);
  }
  const network = { kind: 'network', id: 'office', create: false };
  for (const proxy of ['http://name:secret@office:80', 'socks://host:80', 'http://office:0']) {
    await invalid({ ...network, network: { proxy } }, 'invalid');
  }
  await invalid({ ...network, network: { proxy: 'http://host:80', keepProxy: true } }, 'invalid');
  const updated = await team.update(saved.version, {
    ...network,
    network: { keepProxy: true, browserProxy: 'Office B' },
  });
  assert.equal(updated.rows[2].browserProxy, 'Office B');
  assert.equal(
    JSON.parse(read(config.file)).networks.office.proxy,
    'https://proxy.example.com:8443',
  );
  assert.ok(!JSON.stringify(updated).includes('proxy.example.com'));
  assert.deepEqual(createTeam(config).list().rows, updated.rows);
  const changed = await team.update(updated.version, {
    kind: 'edit',
    employee: { ...carol, network: 'direct', memoryMiB: 4096 },
  });
  assert.equal(changed.rows[2].proxied, false);
  assert.equal(changed.rows[2].memoryMiB, 4096);
});

test('a deployment holds the manifest lock and releases it even after an error', async (t) => {
  const config = setup(t);
  const editor = createTeam(config);
  const { version } = editor.list();
  const runner = createTeam({
    ...config,
    run: async () => {
      await assert.rejects(() => editor.update(version, add), problem('busy'));
      throw new Error('deployment failed');
    },
  });
  await assert.rejects(runner.execute('alice', 'stop', version), /deployment failed/);
  assert.equal((await editor.update(version, add)).rows.length, 3);
});

test('demo models staged configuration, without touching the file or deployment runner', async (t) => {
  const config = setup(t);
  const team = createTeam({
    ...config,
    demo: true,
    run: () => assert.fail('unexpected Docker call'),
  });
  const run = async (op, id = 'alice') => (await team.execute(id, op, team.list().version))[0];
  const edit = (change) => team.update(team.list().version, change);
  await edit(add);
  assert.equal((await run('status', 'carol')).status, 'unprovisioned');
  await run('apply', 'carol');
  await edit({
    kind: 'network',
    id: 'office',
    create: false,
    network: { keepProxy: true, browserProxy: 'Office A' },
  });
  assert.equal((await run('status')).changed, false);
  await edit({
    kind: 'network',
    id: 'office',
    create: false,
    network: { proxy: 'http://new.example.com:3128' },
  });
  for (const id of ['alice', 'carol']) assert.equal((await run('status', id)).changed, true);
  assert.equal((await run('status', 'bob')).changed, false);
  await assert.rejects(run('sync'), problem('state'));
  await run('stop');
  await assert.rejects(run('enable'), problem('state'));
  assert.deepEqual(await run('sync'), { status: 'disabled', changed: false });
  assert.equal((await run('enable')).status, 'healthy');
  assert.equal((await run('status', 'carol')).changed, true);
  assert.equal(read(config.file), read(example));
});

test('management API validates version, origin, size and schema before changing a team', async (t) => {
  const team = createTeam({ ...setup(t), demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  t.after(() => server.close());
  const { origin, hash } = new URL(url);
  const headers = {
    authorization: `Bearer ${hash.slice(1)}`,
    origin,
    'content-type': 'application/json',
    'if-match': team.list().version,
  };
  const post = (body, extra = {}, path = '/edit') =>
    fetch(origin + path, {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    });
  assert.equal((await post(add, { authorization: '' })).status, 403);
  assert.equal((await post(add, { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(add, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('x'.repeat(8200))).status, 413);
  assert.equal((await post({ ...add, extra: 'bad' })).status, 400);
  const saved = await post(add);
  assert.equal(saved.status, 200);
  assert.ok(!(await saved.text()).includes('proxy.example.com'));
  assert.equal((await post(add)).status, 409);
  assert.equal((await post(undefined, {}, '/stop/alice')).status, 409);
  const version = { 'if-match': team.list().version };
  assert.equal((await post(undefined, version, '/sync/alice')).status, 400);
  assert.equal((await post(undefined, version, '/stop/alice')).status, 200);
});

test(
  'sync requires a stopped instance, checks Compose and preserves data through partial updates',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root } = setup(t);
    const [original] = plan(JSON.parse(read(example)));
    let state = 'running',
      invalid = false;
    const run = async (_, args) => {
      if (args.includes('ps')) return { stdout: JSON.stringify({ State: state }) };
      if (invalid && args.includes('config')) throw new Error('invalid config');
      return { stdout: '' };
    };
    const apply = async (op, row = original) =>
      (await operate(root, [row], op, run, process.getuid()))[0];
    const changed = { ...original, cpus: 2, proxy: 'http://office.example.com:8080' };
    assert.equal((await apply('apply')).status, 'healthy');
    const path = (file) => join(root, 'alice', file);
    const config = path('compose.json'),
      workspace = path('workspace.json');
    const before = read(config),
      old = read(workspace),
      service = read(path('config/service.env'));
    writeFileSync(path('data/state/test-data'), 'kept');
    assert.equal((await apply('sync', changed)).stage, 'stop first');
    await apply('stop', changed);
    assert.equal((await apply('sync', changed)).stage, 'stop first');
    assert.equal((await apply('apply', changed)).status, 'disabled');
    state = 'exited';
    assert.equal((await apply('sync', { ...changed, port: 19001 })).stage, 'immutable');
    assert.equal((await apply('enable', changed)).status, 'failed');
    invalid = true;
    assert.equal((await apply('sync', changed)).stage, 'sync');
    assert.equal(read(config), before);
    assert.equal(read(workspace), old);
    invalid = false;
    writeFileSync(config, JSON.stringify(compose(root, changed)));
    assert.equal((await apply('enable')).status, 'failed');
    assert.equal((await apply('enable', changed)).status, 'failed');
    assert.equal((await apply('sync', changed)).status, 'disabled');
    assert.equal((await apply('status', changed)).status, 'disabled');
    assert.deepEqual(JSON.parse(read(config)), compose(root, changed));
    assert.equal((await apply('enable', changed)).status, 'healthy');
    assert.equal(read(path('config/service.env')), service);
    assert.equal(read(path('data/state/test-data')), 'kept');
    writeFileSync(config, before);
    assert.equal((await apply('apply', changed)).status, 'failed');
  },
);

test('administrators can start with a domain and one network, then add the first employee', async (t) => {
  const config = setup(t);
  writeFileSync(
    config.file,
    JSON.stringify({ domain: 'ai.example.com', networks: { office: {} }, employees: [] }),
  );
  const team = createTeam(config);
  const empty = team.list();
  assert.equal(empty.rows.length, 0);
  assert.equal((await team.update(empty.version, add)).rows[0].id, 'carol');
});

test(
  'demo command starts a working local console from the CLI entry point',
  { timeout: 30000 },
  async (t) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('workspaces.mjs', import.meta.url)), 'demo', fileURLToPath(example)],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const exit = once(child, 'exit');
        child.kill();
        await exit;
      }
    });
    const output = createInterface({ input: child.stdout });
    const { value } = await output[Symbol.asyncIterator]().next();
    assert.ok(value?.startsWith('Open privately on the local machine: http://127.0.0.1:'));
    const { origin, hash } = new URL(value.split(' ').at(-1));
    const response = await fetch(origin + '/list', {
      headers: { authorization: `Bearer ${hash.slice(1)}` },
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.demo, true);
    assert.equal(data.rows.length, 2);
  },
);

test('network assignment is atomic and disabled networks cannot receive employees', async (t) => {
  const config = setup(t);
  const team = createTeam(config);
  const original = team.list();
  const version = original.version;
  const assign = { kind: 'assign', id: 'office', employees: ['alice', 'bob'] };
  assert.equal(original.networks.find((n) => n.id === 'office').protocol, 'HTTPS');
  await assert.rejects(
    () => team.update(version, { kind: 'toggle', id: 'direct', disabled: true }),
    problem('assigned'),
  );
  for (const employees of [[], ['bob', 'missing'], ['bob', 'bob']])
    await assert.rejects(() => team.update(version, { ...assign, employees }), problem('invalid'));
  assert.equal(team.list().version, version);
  const assigned = await team.update(version, assign);
  assert.deepEqual(
    assigned.rows.map((r) => r.network),
    ['office', 'office'],
  );
  await assert.rejects(() => team.update(version, assign), problem('stale'));
  const retired = await team.update(assigned.version, {
    kind: 'toggle',
    id: 'direct',
    disabled: true,
  });
  assert.equal(
    createTeam(config)
      .list()
      .networks.find((n) => n.id === 'direct').disabled,
    true,
  );
  await assert.rejects(
    () => team.update(retired.version, { ...assign, id: 'direct' }),
    problem('invalid'),
  );
  await assert.rejects(
    () => team.update(retired.version, { kind: 'add', employee: { ...carol, network: 'direct' } }),
    problem('invalid'),
  );
  const active = await team.update(retired.version, {
    kind: 'toggle',
    id: 'direct',
    disabled: false,
  });
  assert.equal(active.version, assigned.version);
});
