import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { certificate } from './tls.mjs';

let openssl = process.platform !== 'win32';
try {
  if (openssl) execFileSync('openssl', ['version'], { stdio: 'pipe' });
} catch {
  openssl = false;
}

// Only this config is used, never the system's openssl.cnf: its default v3_ca section plus
// -addext can leave the root with two basicConstraints (LibreSSL, the openssl macOS ships, adds
// rather than replaces), and OpenSSL, so Node, refuses such a certificate as an issuer.
const config = `[req]
distinguished_name = dn
[dn]
[ca]
basicConstraints = critical,CA:TRUE
[leaf]
subjectAltName = DNS:ai.example.org
`;

function issue(dir, name, subject, issuer, extensions, serial) {
  const ssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  writeFileSync(join(dir, 'openssl.cnf'), config);
  const key = ['-config', 'openssl.cnf', '-newkey', 'rsa:2048', '-nodes', '-sha256'];
  const out = ['-subj', subject, '-keyout', name + '.key', '-out'];
  if (!issuer) {
    ssl('req', '-x509', ...key, '-extensions', extensions, '-days', '2', ...out, name + '.pem');
    return;
  }
  ssl('req', ...key, ...out, name + '.csr');
  ssl(
    'x509',
    '-req',
    '-sha256',
    '-in',
    name + '.csr',
    '-CA',
    issuer + '.pem',
    '-CAkey',
    issuer + '.key',
    '-set_serial',
    String(serial),
    '-days',
    '2',
    '-extfile',
    'openssl.cnf',
    '-extensions',
    extensions,
    '-out',
    name + '.pem',
  );
}

test('the certificate chain must be complete and in order', { skip: !openssl }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cctun-tls-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  issue(dir, 'root', '/CN=Example Root', '', 'ca');
  issue(dir, 'int', '/CN=Example Intermediate', 'root', 'ca', 2);
  issue(dir, 'leaf', '/CN=ai.example.org', 'int', 'leaf', 3);
  const pem = (name) => readFileSync(join(dir, name + '.pem'), 'utf8');
  writeFileSync(join(dir, 'privkey.pem'), readFileSync(join(dir, 'leaf.key')));
  const check = (...names) => {
    writeFileSync(join(dir, 'fullchain.pem'), names.map(pem).join(''));
    const warnings = [];
    certificate(dir, 'ai.example.org', (text) => warnings.push(text));
    return warnings;
  };
  assert.deepEqual(check('leaf', 'int', 'root'), []);
  // The internal root is not in Node's store: warn, but do not refuse an internal CA.
  assert.equal(check('leaf', 'int').length, 1);
  // The common mistake: cert.pem (leaf only) instead of fullchain.pem.
  assert.match(check('leaf')[0], /fullchain/);
  assert.throws(() => check('leaf', 'root', 'int'), /证书链顺序/);
  assert.throws(() => check('int', 'leaf'), /域名/);
});
