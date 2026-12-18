import { unlinkSync, chownSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const proxyRef = z.string().regex(/^[a-f0-9]{32}$/);
const credential = z.string().refine((s) => !!s.trim() && !/\p{Cc}/u.test(s) && s.isWellFormed());
export const proxyCredentials = z.strictObject({
  username: credential.max(256).refine((s) => !s.includes(':')),
  password: credential.max(1024),
});

// Windows has no POSIX permission bits to check, as in fleet-store and monitor.
const exposed = (stat) => process.platform !== 'win32' && stat.mode & 0o077;
function vault(root, create = false) {
  const dir = join(root, '.proxy-secrets');
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const path of [root, dir]) {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || exposed(stat)) throw new Error('Expected private proxy directory');
  }
  return dir;
}

// The manifest contains only an opaque revision. Bind each secret to its environment and endpoint.
export function saveProxy(root, row, auth) {
  const file = join(vault(root, true), proxyRef.parse(row.proxyAuth));
  const content = { id: row.id, proxy: row.proxy, auth: proxyCredentials.parse(auth) };
  writeFileSync(file, JSON.stringify(content), { flag: 'wx', mode: 0o600, flush: true });
  return file;
}
function readPrivate(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || exposed(stat) || stat.size > 16384)
    throw new Error('Invalid proxy credential file');
  return JSON.parse(readFileSync(file, 'utf8'));
}
export function loadProxy(root, row) {
  try {
    const saved = readPrivate(join(vault(root), proxyRef.parse(row.proxyAuth)));
    if (row.id === saved.id && row.proxy === saved.proxy) return proxyCredentials.parse(saved.auth);
  } catch {
    /* Never include the input or filesystem error in deployment diagnostics. */
  }
  throw new Error('Proxy credentials required');
}

// Delete only a verified, superseded secret after the new manifest is durable.
export function retireProxy(root, row) {
  try {
    loadProxy(root, row);
    unlinkSync(join(vault(root), row.proxyAuth));
  } catch {
    /* A stale or missing revision must not invalidate the newly committed manifest. */
  }
}

// Only this file is mounted in the relay. Never put it in the employee's data or config directory.
export function stageProxy(directory, row, auth, owner) {
  const file = join(directory, 'relay-auth.json');
  const content = {
    revision: proxyRef.parse(row.proxyAuth),
    proxy: row.proxy,
    auth: proxyCredentials.parse(auth),
  };
  writeFileSync(file, JSON.stringify(content), { flag: 'wx', mode: 0o600, flush: true });
  if (owner !== process.getuid()) chownSync(file, owner, owner);
}
export function relayCredentials(file, proxy, revision) {
  const saved = readPrivate(file);
  if (!proxy || saved.proxy !== proxy || saved.revision !== proxyRef.parse(revision))
    throw new Error('Proxy configuration mismatch');
  return proxyCredentials.parse(saved.auth);
}
export function relayReady(directory, row) {
  try {
    relayCredentials(join(directory, 'relay-auth.json'), row.proxy, row.proxyAuth);
    return true;
  } catch {
    return false;
  }
}
