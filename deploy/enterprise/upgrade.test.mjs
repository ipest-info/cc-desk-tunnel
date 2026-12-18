import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compose, plan } from './runtime.mjs';
import { rollout, rollback } from './upgrade.mjs';
import { dumpCommand } from './backup-db.mjs';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cctun-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const json = (file, value) => writeFileSync(file, JSON.stringify(value));
test('external backup keeps secrets out of arguments and verifies database certificates', () => {
  const c = {
    mode: 'external',
    host: 'sql.company.test',
    database: 'cctun',
    port: 5432,
    user: 'owner',
    password: ' x $@/ z ',
    ssl: true,
  };
  const { args, input } = dumpCommand(c, 16);
  assert.equal(input, c.password + '\n');
  assert.ok(!args.join(' ').includes(c.password));
  assert.ok(args.includes('PGSSLMODE=verify-full'));
  assert.ok(args.includes('postgres:16-alpine'));
  assert.throws(() => dumpCommand({ ...c, password: 'a\nb' }, 16));
  assert.ok(dumpCommand({ mode: 'docker' }, 16).args.includes('cctun-admin-postgres'));
});
test('rollout skips disabled, stopped and absent workspaces and rolls back the original image', (t) => {
  const root = temp(t);
  const backup = temp(t);
  const manifest = JSON.parse(readFileSync(new URL('workspaces.example.json', import.meta.url)));
  manifest.employees.push(
    ...['carol', 'dana'].map((id, i) => ({ ...manifest.employees[0], id, port: 18200 + i })),
  );
  for (const row of manifest.employees.slice(2)) {
    row.network = row.id;
    manifest.networks[row.id] = {
      proxy: `http://${row.id}.example.com:8888`,
      proxyAuth: row.id[0].repeat(32),
    };
  }
  const saved = plan(manifest);
  manifest.networks.office.proxy = 'https://changed.example.com:8443';
  json(join(root, 'team.json'), manifest);
  for (const row of saved.slice(0, 3)) {
    const dir = join(root, row.id);
    mkdirSync(dir);
    json(join(dir, 'workspace.json'), row);
    json(join(dir, 'compose.json'), compose(root, row));
  }
  writeFileSync(join(root, 'bob', '.disabled'), 'disabled');
  const old = 'sha256:' + 'a'.repeat(64);
  const seen = [];
  assert.throws(
    () =>
      rollout(root, backup, (args) => {
        if (args.includes('ps')) {
          seen.push(args[2].split('-').at(-1));
          return args[2].endsWith('alice') ? 'running' : '';
        }
        if (args[0] === 'inspect') return old;
        if (args[0] === 'image') return 'sha256:' + 'b'.repeat(64);
        assert.ok(args.includes('--wait'));
        throw new Error('unhealthy');
      }),
    /unhealthy/,
  );
  const calls = [];
  rollback(root, backup, (args) => calls.push(args));
  assert.equal(calls.length, 1);
  assert.equal(
    JSON.parse(readFileSync(join(backup, 'restore-alice.json'))).services.proxy.image,
    old,
  );
  rollout(root, backup, (args) => {
    if (args.includes('ps')) seen.push(args[2].split('-').at(-1));
    return '';
  });
  assert.deepEqual(seen, ['alice', 'alice', 'carol']);
});
const posix = { skip: process.platform === 'win32' };
test(
  'Git upgrade uses the upstream snapshot without changing the checkout and refuses dirty sources',
  posix,
  (t) => {
    const base = temp(t);
    const upstream = join(base, 'upstream');
    const repo = join(base, 'checkout');
    const app = join(base, "admin's app");
    mkdirSync(app);
    const git = (...args) =>
      execFileSync('git', args, { cwd: base, stdio: 'pipe', encoding: 'utf8' }).trim();
    git('init', '-b', 'release', upstream);
    mkdirSync(join(upstream, 'deploy', 'enterprise'), { recursive: true });
    const script = join(upstream, 'deploy', 'enterprise', 'install-admin.sh');
    writeFileSync(script, 'echo fixture-failure >&2\nexit 42\n');
    const commit = () => {
      git('-C', upstream, 'add', '.');
      git(
        '-C',
        upstream,
        '-c',
        'user.email=ci@example.org',
        '-c',
        'user.name=CI',
        'commit',
        '-m',
        'fixture',
      );
    };
    commit();
    git('clone', upstream, repo);
    const previous = git('-C', repo, 'rev-parse', 'HEAD');
    const update = () =>
      execFileSync(
        'bash',
        [
          '-ec',
          'set -uo pipefail; source "$1"; app=$2; fail_install(){ exit 1; }; unset SUDO_USER; upgrade_source --upgrade',
          'test',
          new URL('upgrade.sh', import.meta.url).pathname,
          app,
        ],
        { cwd: repo, encoding: 'utf8', stdio: 'pipe' },
      );
    assert.throws(update, (error) => {
      assert.match(error.stderr, /fixture-failure/);
      assert.doesNotMatch(error.stderr, /unbound variable/);
      assert.equal(error.status, 42);
      return true;
    });
    assert.deepEqual(readdirSync(app), []);
    writeFileSync(script, 'cat "$(dirname "$0")/../../.cctun-revision"\n');
    commit();
    assert.ok(update().includes(git('-C', upstream, 'rev-parse', 'HEAD')));
    assert.deepEqual(readdirSync(app), []);
    assert.equal(git('-C', repo, 'rev-parse', 'HEAD'), previous);
    writeFileSync(join(repo, 'unsaved.txt'), 'work');
    assert.throws(update);
    assert.ok(existsSync(join(repo, 'unsaved.txt')));
  },
);
