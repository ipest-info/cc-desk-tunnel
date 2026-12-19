import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { loadProxy } from './proxy-auth.mjs';
import { z } from 'zod';
import { workspaceIdSchema as id } from '../../packages/protocol/src/workspace.ts';

const server = z.strictObject({
  id: id.refine((v) => v !== 'local'),
  host: z
    .string()
    .max(253)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/),
  port: z.int().min(1).max(65535),
  user: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
  hostKey: z.string().regex(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/),
});
const operation = z.union([
  z.strictObject({ kind: z.literal('register'), server }),
  z.strictObject({ kind: z.enum(['test', 'prepare', 'remove']), id }),
  z.strictObject({ kind: z.literal('publicKey') }),
]);
const image = 'cc-tunnel:enterprise';
const preflight = `test "$(uname -s)" = Linux && docker info >/dev/null && docker compose up --help | grep -q -- "--wait "`;
// No browser-supplied command, shell fragment or remote path is accepted.
const prepare = `set -eu
umask 077
${preflight} || exit 1
docker load >/dev/null
install -d -m 700 /opt/cctun-node /srv/cctun-workspaces /srv/cctun-workspaces/keys
cd /opt/cctun-node
stage=$(mktemp -d /opt/cctun-node/release.XXXXXXXX)
cid=$(docker create ${image})
trap "docker rm $cid >/dev/null" EXIT
docker cp "$cid:/app" "$stage/app"
docker cp "$cid:/opt/runtime/node/bin/node" "$stage/node"
"$stage/node" "$stage/app/deploy/enterprise/worker.mjs" check
ln -s "$stage" "$stage.link"
mv -Tf "$stage.link" current`;
const worker = 'cd /opt/cctun-node/current && exec ./node app/deploy/enterprise/worker.mjs';
function sshArgs(target, dir, command) {
  const { id, host, port, user } = server.parse(target);
  return [
    '-F',
    '/dev/null',
    '-T',
    '-o',
    'BatchMode=yes',
    '-o',
    'IdentitiesOnly=yes',
    '-o',
    'IdentityAgent=none',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'GlobalKnownHostsFile=/dev/null',
    '-o',
    `UserKnownHostsFile=${join(dir, id + '.hosts')}`,
    '-o',
    `HostKeyAlias=cctun-${id}`,
    '-o',
    'HostKeyAlgorithms=ssh-ed25519',
    '-o',
    'ConnectTimeout=8',
    '-i',
    join(dir, 'deploy'),
    '-p',
    String(port),
    '-l',
    user,
    '--',
    host,
    `${user === 'root' ? '' : 'sudo -n '}sh -c '${command}'`,
  ];
}
async function transport(target, dir, command, body) {
  const upload = command === prepare;
  const child = spawn('ssh', sshArgs(target, dir, command), {
    timeout: upload ? 1200000 : 180000,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const output = [];
  let size = 0;
  child.stdout.on('data', (part) => {
    size += part.length;
    if (size > 65536) child.kill();
    else output.push(part);
  });
  const done = once(child, 'close');
  const source = upload
    ? spawn('docker', ['save', image], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 1200000 })
    : null;
  try {
    const [[code], [saved]] = await Promise.all([
      done,
      source ? once(source, 'close') : [0],
      pipeline(source?.stdout ?? (body ? [JSON.stringify(body)] : []), child.stdin),
    ]);
    if (code !== 0 || saved !== 0 || size > 65536) throw new Error('ssh');
    return Buffer.concat(output).toString('utf8');
  } finally {
    if (source?.exitCode === null) source.kill();
    if (child.exitCode === null) child.kill();
  }
}
export function serverRegistry(root = '/srv/cctun-workspaces', demo = false, send = transport) {
  const dir = join(root, '.ssh-nodes'),
    file = join(dir, 'servers.json');
  let nodes =
    !demo && existsSync(file) ? z.array(server).parse(JSON.parse(readFileSync(file, 'utf8'))) : [];
  function init() {
    if (demo) return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const info = lstatSync(dir);
    if (!info.isDirectory() || info.mode & 0o077 || info.uid !== process.getuid())
      throw new Error('private directory');
    const key = join(dir, 'deploy');
    if (!existsSync(key))
      execFileSync('ssh-keygen', [
        '-q',
        '-t',
        'ed25519',
        '-N',
        '',
        '-C',
        'cctun-deploy',
        '-f',
        key,
      ]);
  }
  function save(next) {
    if (!demo) {
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true });
      renameSync(file + '.tmp', file);
    }
    nodes = next;
  }
  function get(id) {
    const found = nodes.find((n) => n.id === id);
    if (!found) throw new Error('server');
    return found;
  }
  async function manage(input, rows) {
    const edit = operation.parse(input);
    init();
    if (edit.kind === 'publicKey')
      return {
        publicKey: demo
          ? '演示模式不生成真实密钥'
          : readFileSync(join(dir, 'deploy.pub'), 'utf8').trim(),
      };
    if (edit.kind === 'register') {
      const n = edit.server;
      if (
        nodes.length >= 100 ||
        nodes.some(
          (v) =>
            v.id === n.id || v.hostKey === n.hostKey || (v.host === n.host && v.port === n.port),
        )
      )
        throw new Error('duplicate');
      if (!demo)
        writeFileSync(join(dir, n.id + '.hosts'), `cctun-${n.id} ${n.hostKey}\n`, { mode: 0o600 });
      save([...nodes, n]);
    } else {
      const target = get(edit.id);
      if (edit.kind === 'remove') {
        if (rows.some((row) => row.server === edit.id)) throw new Error('assigned');
        save(nodes.filter((n) => n !== target));
        if (!demo) rmSync(join(dir, target.id + '.hosts'), { force: true });
      } else if (!demo) await send(target, dir, edit.kind === 'test' ? preflight : prepare);
    }
    return {};
  }
  let sessions = 0;
  // Bound public gateway traffic separately from administrator SSH operations.
  // The remote worker accepts only a validated workspace ID and its public port.
  // The deployment key and TLS private key never leave the management host.
  function channel(row) {
    if (sessions >= 128) throw new Error('Gateway busy');
    const target = get(row.server);
    const command = `cd /opt/cctun-node/current && exec ./node app/deploy/enterprise/channel.mjs ${id.parse(row.id)} ${z.int().min(1024).max(65535).parse(row.httpsPort)}`;
    const ssh = spawn('ssh', sshArgs(target, dir, command), { stdio: ['pipe', 'pipe', 'ignore'] });
    const stream = Duplex.from({ readable: ssh.stdout, writable: ssh.stdin });
    ssh.on('error', () => stream.destroy());
    sessions++;
    ssh.once('close', () => {
      sessions--;
      stream.destroy();
    });
    stream.once('close', () => {
      if (ssh.exitCode === null) ssh.kill();
    });
    return stream;
  }
  async function run(row, action) {
    const auth = ['apply', 'sync'].includes(action) ? loadProxy(root, row) : undefined;
    const response = JSON.parse(await send(get(row.server), dir, worker, { row, action, auth }));
    if (action === 'credentials')
      return {
        token: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(response.token),
      };
    return {
      status: z
        .string()
        .regex(/^[a-z-]{1,32}$/)
        .parse(response.status),
      changed: !!response.changed,
      http: z.int().optional().parse(response.http),
      stage: z.string().max(48).optional().parse(response.stage),
    };
  }
  return {
    manage,
    channel,
    run,
    has: (id) => nodes.some((n) => n.id === id),
    list: () => nodes.map(({ id, user, host, port }) => ({ id, user, host, port })),
  };
}
