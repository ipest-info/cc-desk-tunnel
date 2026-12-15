import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nativeDirectory, prepareNativeDirectory } from '../src/claude.ts';

// The directory a session's CLI works in, and the settings the service keeps there for it. Claude may change what is
// in it; the service is not confined as Claude is, so what it finds there must not lead it elsewhere.
function place(t: test.TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), 'native-directory-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const settings = join(nativeDirectory(dataDir, 'root'), '.claude');
  mkdirSync(settings, { recursive: true });
  const prepare = () => prepareNativeDirectory({ executable: 'claude' }, dataDir, 'root');
  const read = () => JSON.parse(readFileSync(join(settings, 'settings.local.json'), 'utf8'));
  return { dataDir, settings, prepare, read };
}
const skip = process.platform === 'win32' && 'links and pipes are made differently on Windows';

test('the retention is set and the session’s other settings are kept', (t) => {
  const { settings, prepare, read } = place(t);
  writeFileSync(join(settings, 'settings.local.json'), JSON.stringify({ model: 'kept' }));
  prepare();
  assert.deepEqual(read(), { model: 'kept', cleanupPeriodDays: 3650 });
  // Nothing is left beside the file.
  assert.deepEqual(readdirSync(settings), ['settings.local.json']);
});

test('settings that do not parse are started over instead of failing every run', (t) => {
  const { settings, prepare, read } = place(t);
  for (const text of ['{ "model": ', 'null', '[1, 2]', '"text"']) {
    writeFileSync(join(settings, 'settings.local.json'), text);
    assert.doesNotThrow(prepare);
    assert.deepEqual(read(), { cleanupPeriodDays: 3650 });
  }
});

test('a link in place of the settings is neither read nor written through', { skip }, (t) => {
  const { dataDir, settings, prepare, read } = place(t);
  const secret = join(dataDir, 'credentials.json');
  writeFileSync(secret, JSON.stringify({ token: 'secret' }));
  symlinkSync(secret, join(settings, 'settings.local.json'));
  prepare();
  assert.deepEqual(JSON.parse(readFileSync(secret, 'utf8')), { token: 'secret' });
  assert.ok(lstatSync(join(settings, 'settings.local.json')).isFile());
  assert.deepEqual(read(), { cleanupPeriodDays: 3650 });
});

test('a link in place of the settings’ directory is not written through', { skip }, (t) => {
  const { dataDir, settings, prepare, read } = place(t);
  const elsewhere = join(dataDir, 'elsewhere');
  mkdirSync(elsewhere);
  rmSync(settings, { recursive: true });
  symlinkSync(elsewhere, settings);
  prepare();
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.ok(lstatSync(settings).isDirectory());
  assert.deepEqual(read(), { cleanupPeriodDays: 3650 });
});

test('a pipe in place of the settings does not hold the service', { skip }, (t) => {
  const { settings, prepare, read } = place(t);
  execFileSync('mkfifo', [join(settings, 'settings.local.json')]);
  prepare();
  assert.deepEqual(read(), { cleanupPeriodDays: 3650 });
});
