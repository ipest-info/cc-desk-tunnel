import { execFile } from 'node:child_process';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  chownSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { uptime } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { workspaceIdSchema, workspaceSchema } from '../../packages/protocol/src/workspace.ts';
import { probeCommand, probeFailure, probeHttp } from '../../apps/server/src/workspace-network.ts';
import { checkApiKey, saveApiKey } from '../../apps/server/src/credentials.ts';

import { proxyRef, loadProxy, stageProxy, relayReady } from './proxy-auth.mjs';

const docker = promisify(execFile);
const hostname = z
  .string()
  .max(218)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const proxy = z
  .string()
  .max(280)
  .regex(/^https?:\/\/[a-zA-Z0-9.-]+:[0-9]{1,5}$/)
  .refine((value) => {
    try {
      return !!new URL(value).hostname && Number(value.split(':').at(-1)) > 0;
    } catch {
      return false;
    }
  });
export const template = z.strictObject({
  disabled: z.boolean().optional(),
  proxy: proxy.optional(),
  proxyAuth: proxyRef.optional(),
  browserProxy: workspaceSchema.shape.browserProxy,
});
export const employee = z.strictObject({
  id: workspaceIdSchema,
  port: z.int().min(1024).max(65535),
  httpsPort: z.int().min(1024).max(65535).optional(),
  network: workspaceIdSchema,
  server: workspaceIdSchema.optional(),
  mode: workspaceSchema.shape.mode,
  memoryMiB: z.int().min(1024).max(65536).default(2048),
  cpus: z.number().min(0.25).max(32).default(1),
  maxRuns: z.int().min(1).max(32).default(1),
});
const manifest = z.strictObject({
  domain: hostname,
  networks: z
    .record(workspaceIdSchema, template)
    .refine((value) => Object.keys(value).length <= 500),
  employees: z.array(employee).max(500),
});
function parseManifest(input) {
  const result = manifest.safeParse(input);
  if (!result.success)
    throw new Error(
      `Invalid configuration at ${result.error.issues.map((i) => i.path.join('.') || 'root').join(', ')}`,
    );
  return result.data;
}
export function plan(input, { legacy = false } = {}) {
  const { domain, networks, employees } = parseManifest(input);
  const ports = new Set(),
    ids = new Set();
  return employees.map((person) => {
    const { id, port, network } = person;
    if (id === 'keys') throw new Error('Reserved employee id: keys');
    if (ids.has(id) || ports.has(port)) throw new Error(`Duplicate employee or port at ${id}`);
    if (!Object.hasOwn(networks, network)) throw new Error(`Unknown network for ${id}`);
    if (networks[network].disabled) throw new Error(`Disabled network for ${id}`);
    ids.add(id);
    ports.add(port);
    if (person.httpsPort) {
      if (ports.has(person.httpsPort) || [17890, 15432].includes(person.httpsPort))
        throw new Error(`Reserved or duplicate HTTPS port at ${id}`);
      ports.add(person.httpsPort);
    }
    const { disabled, ...route } = networks[network];
    const blocked = !route.proxyAuth || !route.proxy;
    if (blocked && !legacy) throw new Error(`Expected a proxy with credentials for ${id}`);
    return {
      ...person,
      ...(blocked ? { blocked: true } : {}),
      host: person.httpsPort ? `${domain}:${person.httpsPort}` : `${id}.${domain}`,
      ...route,
    };
  });
}

// Each Compose project gets its own network. The node's proxy defaults must not bleed into
// employee workspaces, including Docker's auto-injected lowercase client settings.
export function compose(root, row) {
  const { id, port, mode, browserProxy, maxRuns, cpus, memoryMiB } = row;
  const route = 'http://egress-only:3128';
  const directory = join(root, id);
  const noProxy = 'localhost,127.0.0.1,::1';
  return {
    name: `ccdt-${createHash('sha256').update(root).digest('hex').slice(0, 10)}-${id}`,
    networks: { private: { internal: true }, uplink: {} },
    services: {
      relay: {
        image: 'cc-desk-tunnel:enterprise',
        pull_policy: 'never',
        restart: 'unless-stopped',
        entrypoint: ['/opt/runtime/node/bin/node', '/app/deploy/enterprise/relay.mjs'],
        healthcheck: { disable: true },
        read_only: true,
        cap_drop: ['ALL'],
        security_opt: ['no-new-privileges:true'],
        networks: { private: { aliases: ['egress-only'] }, uplink: {} },
        environment: { UPSTREAM: row.proxy, PROXY_REVISION: row.proxyAuth },
        volumes: [
          `${directory}/relay-auth.json:/run/secrets/proxy.json:ro,Z`,
          ...(row.httpsPort ? [`${directory}/gateway:/run/ccdt:Z`] : []),
        ],
        ...(row.httpsPort ? {} : { ports: [`127.0.0.1:${port}:8787`] }),
      },
      proxy: {
        depends_on: ['relay'],
        networks: ['private'],
        image: 'cc-desk-tunnel:enterprise',
        pull_policy: 'never',
        restart: 'unless-stopped',
        stop_grace_period: '30s',

        volumes: [`${directory}/data:/data:Z`, `${directory}/config:/data/config:ro,Z`],
        cpus,
        mem_limit: `${memoryMiB}m`,
        pids_limit: 512,
        cap_drop: ['ALL'],
        security_opt: ['no-new-privileges:true'],
        environment: {
          PROXY_WORKSPACE_ID: id,
          PROXY_MANAGED_WEB: '1',
          PROXY_WORKSPACE_MODE: mode,
          PROXY_MAX_RUNS: String(maxRuns),
          PROXY_BROWSER_ALIAS: mode === 'terminal' ? (browserProxy ?? '') : '',
          HTTP_PROXY: route,
          HTTPS_PROXY: route,
          http_proxy: route,
          https_proxy: route,
          NO_PROXY: noProxy,
          no_proxy: noProxy,
          ALL_PROXY: '',
          all_proxy: '',
        },
        logging: { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3' } },
      },
    },
  };
}

function privateKey(root, id) {
  const path = join(root, 'keys', id);
  if (!lstatSync(join(root, 'keys')).isDirectory()) throw new Error('Expected keys directory');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.mode & 0o077 || stat.size > 4096)
    throw new Error('Expected private key file');
  const key = readFileSync(path, 'utf8').trim();
  checkApiKey(key);
  return key;
}

function prepareGateway(directory, owner) {
  const path = join(directory, 'gateway');
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.mode & 0o077) throw new Error('Invalid gateway directory');
  if (stat.uid !== owner) chownSync(path, owner, owner);
}

// Only a new directory is populated. Publishing it in one rename means an interrupted
// provisioning cannot later be mistaken for an initialized workspace.
export function provision(root, row, owner = process.getuid(), auth = loadProxy(root, row)) {
  const dir = join(root, row.id);
  const json = serialize(row);
  if (existsSync(dir)) {
    if (!lstatSync(dir).isDirectory() || !matches(join(dir, 'workspace.json'), row))
      throw new Error('Existing workspace differs');
    return 'existing';
  }
  const key = row.mode === 'api-key' ? privateKey(root, row.id) : undefined;
  const staging = mkdtempSync(join(root, '.new-'));
  try {
    stageProxy(staging, row, auth, owner);
    if (row.httpsPort) prepareGateway(staging, owner);
    const data = join(staging, 'data'),
      config = join(staging, 'config');
    for (const path of [data, config, join(data, 'state'), join(data, 'config')])
      mkdirSync(path, { mode: 0o700 });
    const service = join(config, 'service.env');
    writeFileSync(
      service,
      [
        `PROXY_TOKEN=${randomBytes(32).toString('hex')}`,
        'PROXY_ADAPTER=claude-code',
        'PROXY_HOST=0.0.0.0',
        'PROXY_PORT=8787',
        'PROXY_TLS_MODE=reverse-proxy',
        'PROXY_DATA_DIR=/data/state',
        'PROXY_RELEASE_REPO=none',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    if (key) saveApiKey(join(data, 'state'), key);
    if (process.getuid() !== owner) {
      for (const path of [data, config, service, join(data, 'state'), join(data, 'config')])
        chownSync(path, owner, owner);
      if (key) chownSync(join(data, 'state', 'credentials.json'), owner, owner);
    }
    writeFileSync(join(staging, 'workspace.json'), json, { mode: 0o600 });
    writeFileSync(
      join(staging, 'compose.json'),
      JSON.stringify(compose(root, row), null, 2) + '\n',
      { mode: 0o600 },
    );
    renameSync(staging, dir);
    return 'created';
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function proxyOrigin(value) {
  return value && new URL(value).origin;
}
export function preview(rows) {
  const counts = new Map();
  for (const row of rows) {
    const origin = proxyOrigin(row.proxy);
    if (origin) counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  return rows.map(
    ({
      id,
      port,
      httpsPort,
      host,
      mode,
      network,
      browserProxy,
      proxy,
      memoryMiB,
      cpus,
      maxRuns,
      server,
      blocked,
    }) => ({
      server,
      blocked,
      id,
      port,
      httpsPort,
      host,
      mode,
      network,
      proxied: !!proxy,
      proxyCount: counts.get(proxyOrigin(proxy)) ?? 0,
      browserProxy: mode === 'terminal' ? browserProxy : undefined,
      memoryMiB,
      cpus,
      maxRuns,
    }),
  );
}

const serialize = (value) => JSON.stringify(value, null, 2) + '\n';
function matches(file, expected) {
  if (!existsSync(file)) return false;
  try {
    return isDeepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), expected);
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

// Serialize changes to a manifest with deployments based on it, across local consoles and the CLI.
export function lockManifest(file) {
  return acquireLock(resolve(file) + '.edit-lock');
}

function bootId() {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  } catch {
    return '';
  }
}
// Field 22 of /proc/<pid>/stat: start time, to tell a reused pid from the original owner.
function startTime(pid) {
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ')[19] || '';
  } catch {
    return '';
  }
}
function readOwner(lock) {
  try {
    const [pid, boot = '', start = ''] = readFileSync(join(lock, 'owner'), 'utf8').split('\n');
    return /^[1-9][0-9]*$/.test(pid) ? { pid: Number(pid), boot, start } : undefined;
  } catch {
    return undefined;
  }
}
// A lock outlives its owner after kill -9, an OOM kill, a dropped SSH worker or a reboot.
// Without recovery every later change answers busy until someone deletes the directory by hand.
function abandoned(lock, owner) {
  if (!owner) {
    // Shell scripts lock without an owner file. Only a lock older than this boot is left over.
    const made = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
    return made !== undefined && made < Date.now() - uptime() * 1000 - 60_000;
  }
  if (owner.boot && bootId() && owner.boot !== bootId()) return true;
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return true;
  }
  const now = startTime(owner.pid);
  return !!(owner.start && now && owner.start !== now);
}
const same = (a, b) => a?.pid === b?.pid && a?.boot === b?.boot && a?.start === b?.start;
export function acquireLock(lock) {
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      break;
    } catch (error) {
      const owner = error.code === 'EEXIST' && attempt === 0 ? readOwner(lock) : undefined;
      if (error.code !== 'EEXIST' || attempt > 0 || !abandoned(lock, owner)) throw error;
      // Move the stale lock aside atomically, then make sure it was the one inspected.
      const trash = `${lock}.stale-${process.pid}-${randomBytes(4).toString('hex')}`;
      try {
        renameSync(lock, trash);
      } catch {
        throw error;
      }
      if (!same(readOwner(trash), owner)) {
        try {
          renameSync(trash, lock);
        } catch {}
        throw error;
      }
      rmSync(trash, { recursive: true, force: true });
    }
  }
  try {
    writeFileSync(join(lock, 'owner'), `${process.pid}\n${bootId()}\n${startTime(process.pid)}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
  } catch (error) {
    rmSync(lock, { recursive: true, force: true });
    throw error;
  }
  return () => rmSync(lock, { recursive: true, force: true });
}

function containers(stdout) {
  const text = stdout.trim();
  if (!text) return [];
  return text.startsWith('[') ? JSON.parse(text) : text.split('\n').map((line) => JSON.parse(line));
}
function isStopped(stdout) {
  return containers(stdout).every((item) => ['exited', 'created', 'dead'].includes(item.State));
}

// Keep disabled user data outside the live namespace. A retry after a partial
// failure can finish even if Docker or one of the renames already succeeded.
async function archiveWorkspace(root, row, run) {
  const id = workspaceIdSchema.parse(row.id);
  if (id === 'keys') throw new Error();
  const directory = join(root, id);
  const keys = join(root, 'keys');
  const key = join(keys, id);
  const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
  if (stat(keys) && !stat(keys).isDirectory()) throw new Error();
  if (stat(key) && !stat(key).isFile()) throw new Error();
  if (stat(directory)) {
    if (!stat(directory).isDirectory()) throw new Error();
    const saved = join(directory, 'workspace.json');
    const file = join(directory, 'compose.json');
    if (
      !stat(saved)?.isFile() ||
      JSON.parse(readFileSync(saved, 'utf8')).id !== id ||
      !stat(file)?.isFile()
    )
      throw new Error();
    if (!stat(join(directory, '.disabled'))?.isFile()) return 'stop first';
    const projectName = compose(root, row).name;
    if (JSON.parse(readFileSync(file, 'utf8')).name !== projectName) throw new Error();
    const project = ['compose', '-p', projectName, '-f', file];
    const options = { encoding: 'utf8', timeout: 30000 };
    const { stdout } = await run(
      'docker',
      [...project, 'ps', '--all', '--format', 'json'],
      options,
    );
    if (!isStopped(stdout)) return 'stop first';
    await run('docker', [...project, 'down'], options);
  }
  if (stat(directory) || stat(key)) {
    const archive = mkdtempSync(join(root, `.deleted-${id}-`));
    if (stat(key)) renameSync(key, join(archive, 'api-key'));
    if (stat(directory)) renameSync(directory, join(archive, 'workspace'));
  }
  return 'removed';
}

export async function operate(
  root,
  rows,
  action,
  run = docker,
  owner = 1000,
  credentials = loadProxy,
) {
  if (!['apply', 'status', 'stop', 'enable', 'check', 'sync', 'revoke', 'remove'].includes(action))
    throw new Error('Expected apply, status, stop, enable, sync, revoke, remove or check');
  if (['stop', 'enable', 'sync', 'remove'].includes(action) && rows.length !== 1)
    throw new Error('Supply one employee id');
  if (!/^\/[a-zA-Z0-9_./-]+$/.test(root) || root !== resolve(root) || root === '/')
    throw new Error('Choose a dedicated absolute workspace root');
  if (
    !['status', 'stop', 'revoke', 'remove'].includes(action) &&
    rows.some(
      (row) =>
        row.blocked ||
        !proxyRef.safeParse(row.proxyAuth).success ||
        !proxy.safeParse(row.proxy).success,
    )
  )
    throw new Error('Authenticated proxy required');
  if (action === 'apply') mkdirSync(root, { recursive: true, mode: 0o700 });
  if (action === 'remove' && !lstatSync(root, { throwIfNoEntry: false }))
    return [{ id: rows[0].id, status: 'removed' }];
  if (['status', 'revoke'].includes(action) && !existsSync(root))
    return rows.map(({ id }) => ({ id, status: 'unprovisioned' }));
  const info = lstatSync(root);
  if (!info.isDirectory() || info.mode & 0o077)
    throw new Error('Expected a private directory (0700)');
  // Status only reads; it must not fail while another process changes a workspace.
  const release = action === 'status' ? undefined : acquireLock(join(root, '.lock'));
  try {
    const reserved = new Map();
    if (action === 'apply') {
      for (const name of readdirSync(root)) {
        if (name === 'keys' || name.startsWith('.')) continue;
        const file = join(root, name, 'workspace.json');
        if (existsSync(file)) reserved.set(JSON.parse(readFileSync(file, 'utf8')).port, name);
      }
    }
    const results = [];
    for (const row of rows) {
      const result = {
        id: row.id,
        url: `wss://${row.host}/ws`,
        mode: row.mode,
        network: row.network,
      };
      const directory = join(root, row.id);
      const disabled = join(directory, '.disabled');
      let stage = 'initialize';
      try {
        if (action === 'remove') {
          stage = 'remove';
          const status = await archiveWorkspace(root, row, run);
          results.push(
            status === 'removed'
              ? { ...result, status }
              : { ...result, status: 'failed', stage: status },
          );
          continue;
        }
        if (action === 'apply') {
          if (reserved.has(row.port) && reserved.get(row.port) !== row.id) {
            stage = 'port reserved';
            throw new Error();
          }
          result.provision = existsSync(directory)
            ? 'existing'
            : provision(root, row, owner, credentials(root, row));
        }
        stage = 'check workspace';
        if (!existsSync(directory) && ['status', 'revoke'].includes(action)) {
          results.push({ ...result, status: 'unprovisioned' });
          continue;
        }
        if (!lstatSync(directory).isDirectory()) throw new Error();
        const saved = JSON.parse(readFileSync(join(directory, 'workspace.json'), 'utf8'));
        if (saved.id !== row.id) throw new Error();
        const composePath = join(directory, 'compose.json');
        const changed =
          !relayReady(directory, row) ||
          !isDeepStrictEqual(saved, row) ||
          !matches(composePath, compose(root, row));
        if (changed) {
          result.changed = true;
          result.url = `wss://${saved.host}/ws`;
          result.mode = saved.mode;
          result.network = saved.network;
        }
        const paused = existsSync(disabled);
        if (action === 'apply' && paused) {
          results.push({ ...result, status: 'disabled' });
          continue;
        }
        if (changed && ['apply', 'enable'].includes(action)) throw new Error();
        if (action === 'enable' && !paused) throw new Error();
        if (action === 'sync') {
          stage = 'stop first';
          if (!paused) throw new Error();
          const suffix = (item) =>
            item.httpsPort ? item.host.split(':')[0] : item.host.slice(item.id.length + 1);
          if (
            ['port', 'mode', 'server'].some((key) => saved[key] !== row[key]) ||
            suffix(row) !== suffix(saved)
          ) {
            stage = 'immutable';
            throw new Error();
          }
          const project = ['compose', '-p', compose(root, row).name, '-f'];
          const options = { encoding: 'utf8', timeout: 30000 };
          const { stdout } = await run(
            'docker',
            [...project, composePath, 'ps', '--all', '--format', 'json'],
            options,
          );
          if (!isStopped(stdout)) throw new Error();
          stage = 'sync';
          const staging = mkdtempSync(join(directory, '.sync-'));
          try {
            stageProxy(staging, row, credentials(root, row), owner);
            if (row.httpsPort) prepareGateway(directory, owner);
            const next = join(staging, 'compose.json');
            writeFileSync(next, serialize(compose(root, row)), { mode: 0o600 });
            writeFileSync(join(staging, 'workspace.json'), serialize(row), { mode: 0o600 });
            await run('docker', [...project, next, 'config', '-q'], options);
            // A partial publish stays disabled. All files must match before enable.
            renameSync(join(staging, 'relay-auth.json'), join(directory, 'relay-auth.json'));
            renameSync(next, composePath);
            renameSync(join(staging, 'workspace.json'), join(directory, 'workspace.json'));
          } finally {
            rmSync(staging, { recursive: true, force: true });
          }
          results.push({ ...result, network: row.network, changed: false, status: 'disabled' });
          continue;
        }
        if (changed && action === 'check') throw new Error();
        if (['stop', 'revoke'].includes(action))
          writeFileSync(disabled, 'disabled\n', { mode: 0o600 });
        // Do not use the employee's curlrc or follow redirects. Only the HTTP status returns to the host.
        const args =
          action === 'check'
            ? ['exec', '-T', 'proxy', ...probeCommand]
            : ['stop', 'revoke'].includes(action)
              ? ['stop']
              : action === 'status'
                ? ['ps', '--all', '--format', 'json']
                : ['up', '-d', '--no-build', '--wait', '--wait-timeout', '120'];
        stage = action;
        const { stdout } = await run(
          'docker',
          [
            'compose',
            '-p',
            compose(root, row).name,
            '-f',
            join(directory, 'compose.json'),
            ...args,
          ],
          { encoding: 'utf8', timeout: 150_000 },
        );
        if (action === 'revoke') {
          const previous = connectionToken(root, row.id);
          const file = join(directory, 'config', 'service.env');
          const next = file + '.' + randomBytes(8).toString('hex');
          const info = lstatSync(file);
          try {
            writeFileSync(
              next,
              readFileSync(file, 'utf8').replace(
                `PROXY_TOKEN=${previous}`,
                `PROXY_TOKEN=${randomBytes(32).toString('hex')}`,
              ),
              { flag: 'wx', mode: 0o600, flush: true },
            );
            if (info.uid !== process.getuid()) chownSync(next, info.uid, info.gid);
            renameSync(next, file);
          } finally {
            rmSync(next, { force: true });
          }
          results.push({ ...result, status: 'disabled' });
        } else if (action === 'check') {
          results.push({ ...result, status: 'reachable', http: probeHttp(stdout) });
        } else if (action === 'status') {
          const items = containers(stdout);
          const item = items.find((c) => !c.Service || c.Service === 'proxy');
          const relay = items.find((c) => c.Service === 'relay');
          const status =
            item?.Service && relay?.State !== 'running'
              ? 'unhealthy'
              : item?.Health || item?.State || 'absent';
          results.push({
            ...result,
            status: paused ? (isStopped(stdout) ? 'disabled' : 'stop-pending') : status,
          });
        } else {
          if (action === 'enable') rmSync(disabled);
          results.push({ ...result, status: action === 'stop' ? 'disabled' : 'healthy' });
        }
      } catch (error) {
        if (stage === 'check') stage = probeFailure(error);
        results.push({ ...result, status: 'failed', stage });
      }
    }
    return results;
  } finally {
    release?.();
  }
}

export function connectionToken(root, id) {
  workspaceIdSchema.parse(id);
  let path = root;
  for (const part of [id, 'config']) {
    path = join(path, part);
    if (!lstatSync(path).isDirectory()) throw new Error('Invalid environment');
  }
  const file = join(path, 'service.env');
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1 || info.mode & 0o077 || info.size > 8192)
    throw new Error('Invalid configuration');
  const token = /^PROXY_TOKEN=([a-f0-9]{64})$/m.exec(readFileSync(file, 'utf8'))?.[1];
  if (!token) throw new Error('Missing credential');
  return token;
}
