import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileRemovalHook, removalHookCommand } from '../src/removal-hook.ts';

// The command a terminal's CLI runs before every Bash call: one that names no computer passes in the shell without
// starting Node, which is most of them; one for a computer is checked, and a removal there refused, or asked about
// where the check cannot rule one out.
const skip = process.platform === 'win32' ? 'a terminal runs on Linux' : false;
const hook = (command: string) =>
  execFileSync('sh', ['-c', removalHookCommand('/home/alex/app')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '--require=/nonexistent-so-node-would-fail' },
  });

test('a command for this server starts no Node', { skip }, () => {
  // Node would not start with these options: the shell answered alone.
  assert.equal(hook('rm -rf ~'), '');
  assert.equal(hook('ls -la && git status'), '');
});

const answer = (command: string) =>
  JSON.parse(
    execFileSync('sh', ['-c', removalHookCommand('/home/alex/app')], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
      encoding: 'utf8',
    }),
  );

test(
  "a removal on one of the user's computers is refused, and cannot be approved",
  { skip },
  () => {
    const refused = answer("ssh device-bash <<'SH'\nrm -rf ~\nSH");
    assert.equal(refused.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(
      refused.hookSpecificOutput.permissionDecisionReason,
      /critical path: ~ \(on device-bash\)\. .*it was not run, and it cannot be approved/,
    );
  },
);

// sudo's -n, -s and -k are flags: the word after them is the command, not a value of theirs.
for (const command of [
  'sudo -n rm -rf /',
  'sudo -k rm -rf ~',
  'sudo -s rm -rf /',
  'sudo -nu root rm -rf /',
  'sudo --user=root -n rm -rf ~',
  'env -u HOME rm -rf ~',
  'FOO="$BAR" rm -rf ~',
])
  test(`a removal behind a wrapper's options is refused: ${command}`, { skip }, () => {
    assert.equal(
      answer(`ssh device-bash <<'SH'\n${command}\nSH`).hookSpecificOutput.permissionDecision,
      'deny',
    );
  });

test('a removal the check cannot rule out is asked about, not refused', { skip }, () => {
  // Commands run by commands deeper than the check follows.
  let command = 'rm -rf ~';
  for (let depth = 0; depth < 8; depth++) command = `bash -c ${JSON.stringify(command)}`;
  const asked = answer(`ssh device-bash <<'SH'\n${command}\nSH`);
  assert.equal(asked.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(asked.hookSpecificOutput.permissionDecisionReason, /not ruled out/);
});

test('a compile cache that cannot be made leaves the hook uncompiled, and the service starting', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'removal-hook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // A file where the cache's parent directory should be.
  writeFileSync(join(root, 'state'), '');
  const warn = t.mock.method(console, 'warn', () => {});
  await compileRemovalHook(join(root, 'state', 'compile-cache'));
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(removalHookCommand(), /NODE_COMPILE_CACHE/);
});
