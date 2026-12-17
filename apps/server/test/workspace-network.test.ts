import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandSchema, workspaceNetworkSchema } from '@cc-desk-tunnel/protocol';
import { workspaceProbe, probeCommand } from '../src/workspace-network.ts';
import { browserCommands } from '../src/web-commands.ts';

test('workspace probe has a single target, no credentials and no model request', async () => {
  assert.equal(probeCommand.at(-1), 'https://api.anthropic.com/');
  assert.equal(probeCommand[1], '-q');
  assert.ok(probeCommand.includes('--head'));
  assert.ok(!probeCommand.includes('--location'));
  assert.ok(!browserCommands.has('workspace.check'));
  const command = { type: 'workspace.check', requestId: crypto.randomUUID() };
  assert.ok(commandSchema.safeParse(command).success);
  assert.ok(!commandSchema.safeParse({ ...command, url: 'https://example.org' }).success);
  let calls = 0;
  const probe = workspaceProbe(async () => {
    calls++;
    return '200:404';
  });
  const results = await Promise.all([probe(), probe(), probe()]);
  assert.deepEqual(await probe(), results[0]);
  assert.equal(calls, 1);
  for (const result of results) {
    assert.ok(result.status === 'reachable' && result.http === 404);
    assert.ok(workspaceNetworkSchema.safeParse(result).success);
  }
});

test('workspace diagnostics do not return process errors or raw output', async () => {
  for (const [code, stage] of [
    [5, 'proxy-dns'],
    [6, 'dns'],
    [7, 'connect'],
    [28, 'timeout'],
    [35, 'tls'],
    [60, 'certificate'],
    [99, 'check'],
  ]) {
    const result = await workspaceProbe(async () => {
      throw Object.assign(new Error('private'), { code, stdout: 'secret' });
    })();
    assert.deepEqual(result, { status: 'failed', stage, checkedAt: result.checkedAt });
    assert.ok(workspaceNetworkSchema.safeParse(result).success);
  }
  for (const output of ['000', '600', '404 private'])
    assert.equal((await workspaceProbe(async () => output)()).status, 'failed');
});

test('an HTTPS proxy can reject CONNECT before an endpoint returns a status', async () => {
  const report = await workspaceProbe(async () => {
    throw Object.assign(new Error('curl failed'), { code: 56, stdout: '407:000' });
  })();
  assert.ok(report.status === 'failed' && report.stage === 'proxy-auth');
  for (const output of ['000:407', '407:000', '407']) {
    const result = await workspaceProbe(async () => output)();
    assert.ok(result.status === 'failed' && result.stage === 'proxy-auth');
  }
  const direct = await workspaceProbe(async () => '000:404')();
  assert.ok(direct.status === 'reachable' && direct.http === 404);
  for (const stdout of ['502:000', '403:000']) {
    const refused = await workspaceProbe(async () => {
      throw Object.assign(new Error('curl failed'), { code: 56, stdout });
    })();
    assert.ok(refused.status === 'failed' && refused.stage === 'proxy-refused');
    assert.ok(workspaceNetworkSchema.safeParse(refused).success);
  }
});
