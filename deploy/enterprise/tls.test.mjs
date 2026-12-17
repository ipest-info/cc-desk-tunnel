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

function issue(dir, name, subject, issuer, extension) {
  const ssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  writeFileSync(join(dir, name + '.ext'), extension + '\n');
  if (!issuer) {
    ssl(
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      subject,
      '-addext',
      extension,
      '-keyout',
      name + '.key',
      '-out',
      name + '.pem',
    );
    return;
  }
  ssl(
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-subj',
    subject,
    '-keyout',
    name + '.key',
    '-out',
    name + '.csr',
  );
  ssl(
    'x509',
    '-req',
    '-in',
    name + '.csr',
    '-CA',
    issuer + '.pem',
    '-CAkey',
    issuer + '.key',
    '-CAcreateserial',
    '-days',
    '2',
    '-extfile',
    name + '.ext',
    '-out',
    name + '.pem',
  );
}

test('the certificate chain must be complete and in order', { skip: !openssl }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ccdt-tls-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  issue(dir, 'root', '/CN=Example Root', '', 'basicConstraints=critical,CA:TRUE');
  issue(dir, 'int', '/CN=Example Intermediate', 'root', 'basicConstraints=critical,CA:TRUE');
  issue(dir, 'leaf', '/CN=ai.example.org', 'int', 'subjectAltName=DNS:ai.example.org');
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
