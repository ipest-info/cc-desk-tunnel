import { loadProxy, saveProxy } from './proxy-auth.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startAdmin } from './admin.mjs';
import { createTeam, TeamError } from './team.mjs';
import { compose, operate, plan } from './workspaces.mjs';

const example = new URL('workspaces.example.json', import.meta.url);
const read = (file) => readFileSync(file, 'utf8');
const carol = { id: 'carol', port: 18003, mode: 'terminal' };
const add = {
  kind: 'add',
  employee: carol,
  network: {
    proxy: 'http://carol.example.com:3128',
    auth: { username: 'demo-user', password: 'test-only' },
  },
};
const problem = (code) => (e) => e instanceof TeamError && e.message === code;
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'cctun-team-'));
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
  await invalid({ ...add, employee: { ...carol, id: 'dana' } }, 'port');
  for (const [patch, code] of [
    [{ mode: 'api-key' }, 'immutable'],
    [{ port: 20000 }, 'immutable'],
    [{ network: 'missing' }, 'invalid'],
    [{ cpus: 99 }, 'invalid'],
    [{ token: 'secret' }, 'invalid'],
  ]) {
    await invalid({ ...add, kind: 'edit', employee: { ...carol, ...patch } }, code);
  }
  const edit = { kind: 'edit', employee: carol };
  for (const proxy of ['http://name:secret@office:80', 'socks://host:80', 'http://office:0'])
    await invalid({ ...edit, network: { proxy } }, 'invalid');
  await invalid({ ...edit, network: {} }, 'proxy-required');
  await invalid(
    { ...edit, network: { proxy: 'https://PROXY.example.com:8443' } },
    'proxy-required',
  );
  const changed = await team.update(saved.version, {
    ...edit,
    employee: { ...carol, memoryMiB: 4096 },
    network: { keepProxy: true, browserProxy: 'Office B' },
  });
  assert.equal(changed.rows[2].browserProxy, 'Office B');
  assert.equal(JSON.parse(read(config.file)).networks.carol.proxy, add.network.proxy);
  assert.ok(!JSON.stringify(changed).includes('carol.example.com'));
  assert.deepEqual(createTeam(config).list().rows, changed.rows);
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
  const employee = { id: 'alice', port: 18001, mode: 'terminal' };
  await edit({ kind: 'edit', employee, network: { keepProxy: true, browserProxy: 'Office A' } });
  assert.equal((await run('status')).changed, false);
  await edit({
    kind: 'edit',
    employee,
    network: {
      proxy: 'http://new.example.com:3128',
      auth: { username: 'demo-user', password: 'test-only' },
    },
  });
  assert.equal((await run('status')).changed, true);
  assert.equal((await run('status', 'bob')).changed, false);
  await assert.rejects(run('sync'), problem('state'));
  await run('stop');
  await assert.rejects(run('enable'), problem('state'));
  assert.deepEqual(await run('sync'), { status: 'disabled', changed: false });
  assert.equal((await run('enable')).status, 'healthy');
  assert.equal((await run('status', 'carol')).changed, false);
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
    const changed = {
      ...original,
      cpus: 2,
      httpsPort: 28001,
      host: 'ai.example.com:28001',
      proxy: 'http://office.example.com:8080',
      proxyAuth: 'c'.repeat(32),
    };
    for (const row of [original, changed])
      saveProxy(root, row, { username: 'demo-user', password: 'test-only' });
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

test('legacy direct routes are blocked until individually repaired', async (t) => {
  const config = setup(t);
  const manifest = JSON.parse(read(config.file));
  delete manifest.networks.office.proxy;
  manifest.employees[1].network = 'office';
  assert.throws(() => plan(manifest));
  writeFileSync(config.file, JSON.stringify(manifest));
  const team = createTeam({ ...config, demo: true });
  const { version } = team.list();
  await assert.rejects(team.execute('alice', 'apply', version), problem('proxy-required'));
  await assert.rejects(
    team.update(version, { kind: 'assign', employees: ['alice'], id: 'office' }),
    problem('invalid'),
  );
  const saved = await team.update(version, {
    kind: 'edit',
    employee: { id: 'alice', port: 18001, mode: 'terminal' },
    network: add.network,
  });
  assert.equal(saved.rows[1].blocked, true);
  assert.ok(!saved.rows[0].blocked);
});

test(
  'unauthenticated legacy proxies require repair and password rotation never exposes secrets',
  { skip: process.platform === 'win32' },
  async (t) => {
    const config = setup(t);
    const manifest = JSON.parse(read(config.file));
    delete manifest.networks.office.proxyAuth;
    writeFileSync(config.file, JSON.stringify(manifest));
    assert.throws(() => plan(manifest), /credentials/);
    const run = async (root, rows, action) =>
      operate(root, rows, action, async () => ({ stdout: '' }), process.getuid());
    const team = createTeam({ ...config, run });
    const { version, rows } = team.list();
    assert.ok(rows.every((r) => r.blocked)); // missing revision and missing private file
    await assert.rejects(team.execute('alice', 'apply', version), problem('proxy-required'));
    await assert.rejects(team.credentials('alice', version), problem('state'));
    const edit = (auth) =>
      team.update(team.list().version, {
        kind: 'edit',
        employee: { id: 'alice', port: 18001, mode: 'terminal' },
        network: { keepProxy: true, auth },
      });
    const valid = { username: 'external-account', password: '  special@:$ 密码  ' };
    for (const auth of [
      undefined,
      {},
      { username: 'user' },
      { password: 'pass' },
      { ...valid, password: ' ' },
      { ...valid, username: 'a:b' },
      { ...valid, password: '\r\n' },
    ])
      await assert.rejects(edit(auth), problem('proxy-required'));
    const saved = await edit(valid);
    assert.ok(!saved.rows[0].blocked);
    const exec = async (action) => (await team.execute('alice', action, team.list().version))[0];
    assert.equal((await exec('apply')).status, 'healthy');
    const file = (name) => join(config.root, 'alice', name);
    const secret = file('relay-auth.json');
    assert.equal(statSync(secret).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(read(secret)).auth, valid);
    const before = read(file('compose.json'));
    assert.ok(!JSON.parse(before).services.proxy.volumes.join().includes('relay-auth'));
    const publicData = JSON.stringify([
      saved,
      read(config.file),
      before,
      read(file('workspace.json')),
      read(file('config/service.env')),
    ]);
    for (const text of Object.values(valid)) assert.ok(!publicData.includes(text));
    const rotated = { ...valid, password: 'new-pass' };
    await edit(rotated);
    assert.equal((await exec('status')).changed, true);
    assert.deepEqual(JSON.parse(read(secret)).auth, valid);
    await exec('stop');
    assert.equal((await exec('enable')).status, 'failed');
    assert.equal((await exec('sync')).status, 'disabled');
    assert.notEqual(read(file('compose.json')), before);
    assert.deepEqual(JSON.parse(read(secret)).auth, rotated);
    assert.equal((await exec('enable')).status, 'healthy');
    await exec('stop');
    rmSync(secret);
    assert.equal((await exec('enable')).status, 'failed');
  },
);

test(
  'shared endpoints count bindings, not credentials, and secrets survive source deletion',
  { skip: process.platform === 'win32' },
  async (t) => {
    const config = setup(t);
    const team = createTeam(config);
    const first = await team.update(team.list().version, add);
    const employee = { id: 'dana', port: 18004, mode: 'terminal' };
    const reuse = { kind: 'add', employee, network: { reuseFrom: 'carol' } };
    for (const network of [
      { reuseFrom: 'alice' },
      { reuseFrom: 'missing' },
      { reuseFrom: 'carol', auth: add.network.auth },
      { reuseFrom: 'carol', proxy: add.network.proxy },
      { reuseFrom: 'carol', keepProxy: true },
    ]) {
      await assert.rejects(team.update(first.version, { ...reuse, network }), TeamError);
    }
    const saved = await team.update(first.version, reuse);
    assert.deepEqual(
      saved.rows.slice(2).map((r) => r.proxyCount),
      [2, 2],
    );
    assert.deepEqual(team.proxyCount(saved.version, { id: 'dana', reuseFrom: 'carol' }), {
      current: 2,
      after: 2,
    });
    assert.deepEqual(team.proxyCount(saved.version, { proxy: 'http://CAROL.example.com:3128' }), {
      current: 2,
      after: 3,
    });
    assert.deepEqual(team.proxyCount(saved.version, { proxy: 'https://carol.example.com:3128' }), {
      current: 0,
      after: 1,
    });
    assert.doesNotMatch(JSON.stringify(saved), /test-only|demo-user|carol.example.com|proxyAuth/);
    const [, , source, copy] = plan(JSON.parse(read(config.file)));
    assert.notEqual(source.proxyAuth, copy.proxyAuth);
    assert.deepEqual(loadProxy(config.root, copy), add.network.auth);
    const manual = await team.update(saved.version, {
      ...add,
      employee: { ...employee, id: 'elliot', port: 18005 },
      network: {
        proxy: 'http://CAROL.example.com:3128',
        auth: { username: 'other', password: 'another' },
      },
    });
    assert.deepEqual(
      manual.rows.slice(2).map((r) => r.proxyCount),
      [3, 3, 3],
    );
    const remove = { id: 'carol', confirm: 'carol' };
    await assert.rejects(team.remove(saved.version, remove, assert.fail), problem('stale'));
    await team.remove(manual.version, remove, async (id) => assert.equal(id, 'carol'));
    assert.throws(() => loadProxy(config.root, source));
    assert.deepEqual(loadProxy(config.root, copy), add.network.auth);
    const remaining = createTeam(config).list();
    assert.deepEqual(
      remaining.rows.slice(2).map((r) => r.proxyCount),
      [2, 2],
    );
    const moved = await team.update(remaining.version, {
      kind: 'edit',
      employee,
      network: { ...add.network, proxy: 'http://different.example.com:3128' },
    });
    assert.deepEqual(
      moved.rows.slice(2).map((r) => r.proxyCount),
      [1, 1],
    );
  },
);

test(
  'removal requires a disabled, stopped project and archives only its data and preloaded key',
  { skip: process.platform === 'win32' },
  async (t) => {
    const config = setup(t);
    const calls = [];
    let state = 'running';
    const docker = async (_, args) => {
      calls.push(args);
      if (args.includes('down') && state === 'broken') throw new Error('unavailable');
      return { stdout: state === 'running' ? '[{"State":"running"}]' : '[]' };
    };
    const team = createTeam({
      ...config,
      run: (root, rows, op) => operate(root, rows, op, docker, process.getuid()),
    });
    const { version } = await team.update(team.list().version, add);
    const remove = (cleanup = assert.fail) =>
      team.remove(version, { id: 'carol', confirm: 'carol' }, cleanup);
    await team.execute('carol', 'apply', version);
    await assert.rejects(remove(), problem('stop first'));
    await team.execute('carol', 'stop', version);
    await assert.rejects(remove(), problem('stop first'));
    assert.ok(!calls.some((args) => args.includes('down')));
    state = 'broken';
    await assert.rejects(remove(), problem('remove'));
    assert.equal(team.list().version, version);
    state = 'exited';
    mkdirSync(join(config.root, 'keys'));
    writeFileSync(join(config.root, 'keys', 'carol'), 'key-file');
    writeFileSync(join(config.root, 'keys', 'bob'), 'other');
    await assert.rejects(
      remove(async () => {
        throw new Error('database failure');
      }),
      /database failure/,
    );
    assert.equal(team.list().version, version);
    await remove(async () => {});
    assert.equal(team.list().rows.length, 2);
    const archived = readdirSync(config.root).find((name) => name.startsWith('.deleted-carol-'));
    assert.equal(statSync(join(config.root, archived)).mode & 0o777, 0o700);
    assert.equal(read(join(config.root, archived, 'api-key')), 'key-file');
    assert.equal(read(join(config.root, 'keys', 'bob')), 'other');
    assert.equal(
      JSON.parse(read(join(config.root, archived, 'workspace', 'workspace.json'))).id,
      'carol',
    );
    assert.ok(
      !existsSync(join(config.root, 'carol')) && !existsSync(join(config.root, 'keys', 'carol')),
    );
    symlinkSync(join(config.root, archived, 'workspace'), join(config.root, 'alice'));
    await assert.rejects(
      team.remove(team.list().version, { id: 'alice', confirm: 'alice' }, assert.fail),
      problem('remove'),
    );
  },
);
