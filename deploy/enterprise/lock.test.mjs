import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { acquireLock } from './runtime.mjs';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'cctun-lock-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'team.json.edit-lock');
}
function deadPid() {
  return spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  }).stdout;
}

test('a lock records its owner and is removed on release', (t) => {
  const lock = temp(t);
  const release = acquireLock(lock);
  assert.equal(readFileSync(join(lock, 'owner'), 'utf8').split('\n')[0], String(process.pid));
  assert.throws(() => acquireLock(lock), { code: 'EEXIST' });
  release();
  assert.equal(existsSync(lock), false);
  acquireLock(lock)();
});

test(
  'a lock left by a process that died or by an earlier boot is recovered',
  { skip: process.platform === 'win32' },
  (t) => {
    const lock = temp(t);
    mkdirSync(lock);
    writeFileSync(join(lock, 'owner'), `${deadPid()}\n\n\n`);
    const release = acquireLock(lock);
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8').split('\n')[0], String(process.pid));
    release();

    mkdirSync(lock);
    writeFileSync(join(lock, 'owner'), `${process.pid}\nanother-boot\n\n`);
    if (existsSync('/proc/sys/kernel/random/boot_id')) acquireLock(lock)();
    else assert.throws(() => acquireLock(lock), { code: 'EEXIST' });
    rmSync(lock, { recursive: true, force: true });

    // Shell scripts lock without an owner file: only a lock from before this boot is stale.
    mkdirSync(lock);
    assert.throws(() => acquireLock(lock), { code: 'EEXIST' });
    utimesSync(lock, new Date(0), new Date(0));
    acquireLock(lock)();
  },
);

test('a lock held by a running process stays busy', (t) => {
  const lock = temp(t);
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner'), `${process.pid}\n\n\n`);
  assert.throws(() => acquireLock(lock), { code: 'EEXIST' });
  assert.equal(existsSync(join(lock, 'owner')), true);
});
