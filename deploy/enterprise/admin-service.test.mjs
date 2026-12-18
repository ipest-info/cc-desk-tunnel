import { memoryDatabase } from './postgres.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:https';
import { certificate } from './tls.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { initialize, serve } from './admin-service.mjs';
import { startAdmin } from './admin.mjs';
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
    manifest.networks.direct = {};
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
test('console exposes the Roxy helper bundle without exposing credentials', async (t) => {
  const { server, url } = await startAdmin([], undefined, undefined);
  t.after(() => server.close());
  for (const path of [
    '/client-guides/roxy/README.md',
    '/client-guides/roxy/README.en.md',
    '/client-guides/roxy/macos/roxy-claude-auth.sh',
    '/client-guides/roxy/windows/roxy-claude-auth.ps1',
    '/client-guides/roxy/shared/roxy-api-runner.mjs',
    '/client-guides/roxy/shared/roxy-cjk-shield/manifest.json',
    '/client-guides/roxy/shared/roxy-cjk-shield/shield.js',
  ]) {
    const response = await fetch(new URL(path, url));
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-disposition') ?? '', /attachment/);
    assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
});

function setupTLS(root) {
  const dir = join(root, '.admin-tls');
  mkdirSync(dir);
  const cert = join(dir, 'fullchain.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      '/CN=ai.example.org',
      '-keyout',
      join(dir, 'privkey.pem'),
      '-out',
      cert,
    ],
    { stdio: 'pipe' },
  );
  assert.throws(() => certificate(dir, 'wrong.example.org'), /域名/);
  return read(cert);
}

test(
  'installed HTTPS console checks origin, protects setup and preserves accounts across restart',
  posix,
  async (t) => {
    const { temp, root } = paths(t);
    const domain = 'ai.example.org';
    initialize(root, domain);
    const ca = setupTLS(root);
    const address = join(temp, 'admin-url');
    const db = await memoryDatabase();
    t.after(() => db.close());
    for (const first of [true, false]) {
      const server = await serve(root, temp, 0, db);
      try {
        assert.equal(server.address().address, '0.0.0.0');
        const port = server.address().port;
        assert.equal(statSync(address).mode & 0o777, 0o600);
        const url = new URL(read(address).trim());
        assert.equal(url.origin, `https://${domain}:${port}`);
        assert.equal(url.hash.startsWith('#setup='), first);
        const probe = (path, host = url.host, origin = url.origin) =>
          new Promise((resolve, reject) => {
            const post = ['/setup', '/login'].includes(path);
            const headers = {
              Host: host,
              Origin: origin,
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + url.hash.slice(7),
            };
            const req = request(
              {
                hostname: '127.0.0.1',
                servername: domain,
                ca,
                port,
                path,
                method: post ? 'POST' : 'GET',
                headers,
              },
              (res) => {
                res.resume();
                resolve(res.statusCode);
              },
            );
            req.on('error', reject);
            req.end(
              post
                ? JSON.stringify({ name: 'operator', password: 'test-example-phrase' })
                : undefined,
            );
          });
        assert.equal(await probe('/entry'), 200);
        assert.equal(await probe('/'), 200);
        assert.equal(await probe('/list'), first ? 401 : 403);
        assert.equal(await probe('/', `other.example.org:${port}`), 403);
        const path = first ? '/setup' : '/login';
        for (const from of ['', `http://${url.host}`, 'https://other.example.org'])
          assert.equal(await probe(path, url.host, from), 403);
        assert.equal(await probe(path), 200);
        assert.equal(read(address).trim(), url.origin + '/');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
      assert.equal(existsSync(address), false);
    }
  },
);
