import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { compose, plan } from './runtime.mjs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const docker = (args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 180000,
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
const composeArgs = (root, row) => [
  'compose',
  '-p',
  compose(root, row).name,
  '-f',
  join(root, row.id, 'compose.json'),
];
const restart = ['up', '-d', '--no-build', '--wait', '--wait-timeout', '120', 'proxy'];

// Operate on the last applied definition. A pending network or quota edit must stay pending.
export function rollout(root, backup, run = docker) {
  const log = join(backup, 'rollout.json');
  const changed = [];
  for (const { id, server, blocked } of plan(read(join(root, 'team.json')), { legacy: true })) {
    if (server || blocked) continue;
    const directory = join(root, id);
    if (!existsSync(directory) || existsSync(join(directory, '.disabled'))) continue;
    const saved = read(join(directory, 'workspace.json'));
    if (
      saved.id !== id ||
      !isDeepStrictEqual(read(join(directory, 'compose.json')), compose(root, saved))
    )
      throw new Error(`工作空间 ${id} 的已应用配置不匹配，已停止更新。`);
    const args = composeArgs(root, saved);
    const container = run([...args, 'ps', '--status', 'running', '-q', 'proxy']);
    if (!container) continue;
    const image = run(['inspect', '--format', '{{.Image}}', container]);
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error('旧镜像不可用。');
    if (image === run(['image', 'inspect', '--format', '{{.Id}}', 'cc-desk-tunnel:enterprise']))
      continue;
    changed.push({ id, image });
    writeFileSync(log + '.tmp', JSON.stringify(changed), { mode: 0o600, flush: true });
    renameSync(log + '.tmp', log);
    console.log(`正在更新员工工作空间 ${id}`);
    run([...args, ...restart]);
  }
}
export function rollback(root, backup, run = docker) {
  const failures = [];
  for (const { id, image } of read(join(backup, 'rollout.json')).reverse()) {
    const override = join(backup, `restore-${id}.json`);
    writeFileSync(override, JSON.stringify({ services: { proxy: { image }, relay: { image } } }), {
      mode: 0o600,
    });
    try {
      run([...composeArgs(root, { id }), '-f', override, ...restart]);
    } catch {
      failures.push(id);
    }
  }
  if (failures.length) throw new Error(`未能恢复工作空间 ${failures.join(', ')}`);
}
if (import.meta.main) {
  const [action, root, backup] = process.argv.slice(2);
  if (action === 'rollout') rollout(root, backup);
  else if (action === 'rollback') rollback(root, backup);
  else throw new Error('未知操作');
}
