import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { initialize, serve } from './admin-service.mjs';
const posix = { skip: process.platform === 'win32' };
const script = fileURLToPath(new URL('install-admin.sh', import.meta.url));
const read = (path) => readFileSync(path, 'utf8');
function paths(t) {
  const temp = mkdtempSync(join(tmpdir(), 'ccdt-install-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  return { temp, root: join(temp, 'workspaces') };
}
test(
  'installer prepares an empty private manifest, preserves edits and refuses conflicting domains',
  posix,
  (t) => {
    const { root } = paths(t);
    const prepare = (domain) =>
      execFileSync('bash', [script, '--prepare', root, domain], { stdio: 'pipe' });
    prepare('ai.example.org');
    const file = join(root, 'team.json');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(root, 'keys')).mode & 0o777, 0o700);
    const manifest = JSON.parse(read(file));
    assert.deepEqual(manifest.employees, []);
    manifest.employees.push({ id: 'test-user', port: 18001, network: 'direct', mode: 'terminal' });
    const expected = JSON.stringify(manifest);
    writeFileSync(file, expected);
    prepare('ai.example.org');
    assert.throws(() => prepare('other.example.org'));
    assert.equal(read(file), expected);
  },
);
test('installer rejects public and symlinked data directories and invalid settings', posix, (t) => {
  const { temp, root } = paths(t);
  assert.throws(() => initialize(root, 'invalid'));
  assert.equal(existsSync(root), false);
  symlinkSync(temp, root);
  assert.throws(() => initialize(root, 'ai.example.org'));
  chmodSync(temp, 0o755);
  assert.throws(() => initialize(temp, 'ai.example.org'));
});
test(
  'service keeps bootstrap link private and existing administrator survives reinstall',
  posix,
  async (t) => {
    const { temp, root } = paths(t);
    const domain = 'ai.example.org';
    const address = join(temp, 'admin-url');
    initialize(root, domain);
    const start = async () => {
      const server = await serve(root, temp, 0);
      const url = new URL(read(address).trim());
      assert.equal(url.hostname, '127.0.0.1');
      assert.equal(statSync(address).mode & 0o777, 0o600);
      return { url, close: () => new Promise((resolve) => server.close(resolve)) };
    };
    const first = await start();
    const login = async (url, route) =>
      fetch(url.origin + route, {
        method: 'POST',
        headers: {
          Origin: url.origin,
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + url.hash.slice(7),
        },
        body: JSON.stringify({ name: 'operator', password: 'test-example-phrase' }),
      });
    try {
      assert.ok(first.url.hash.startsWith('#setup='));
      assert.equal((await login(first.url, '/setup')).status, 200);
      assert.equal(read(address).trim(), first.url.origin + '/');
    } finally {
      await first.close();
    }
    assert.equal(existsSync(address), false);
    initialize(root, domain);
    const second = await start();
    try {
      assert.equal(second.url.hash, '');
      assert.equal((await login(second.url, '/login')).status, 200);
    } finally {
      await second.close();
    }
  },
);
