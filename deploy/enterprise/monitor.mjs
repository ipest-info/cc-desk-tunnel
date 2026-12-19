import { execFile } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { availableParallelism, totalmem, freemem } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { compose } from './runtime.mjs';

const docker = promisify(execFile);
const monthOf = (at) => new Date(at).toISOString().slice(0, 7);
const count = z.int().nonnegative();
const snapshot = z.strictObject({
  id: z.string(),
  month: z.string(),
  at: count,
  requests: count,
  tokens: count,
  priced: count,
  cost: z.number().nonnegative().max(1e9),
});

// Consume only the bounded, aggregate export. Never open the employee's session database.
export function readUsage(root, id, now) {
  let fd;
  try {
    let directory = root;
    const parent = lstatSync(root);
    if (!parent.isDirectory() || (process.platform !== 'win32' && parent.mode & 0o077)) return null;
    for (const part of [id, 'data', 'state']) {
      directory = join(directory, part);
      if (!lstatSync(directory).isDirectory()) return null;
    }
    fd = openSync(
      join(directory, 'workspace-usage.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > 1024) return null;
    const buffer = Buffer.alloc(1025);
    const n = readSync(fd, buffer);
    if (n !== info.size) return null;
    const data = snapshot.parse(JSON.parse(buffer.toString('utf8', 0, n)));
    if (
      data.id !== id ||
      data.at > now + 60000 ||
      data.month !== monthOf(now) ||
      monthOf(data.at) !== data.month ||
      data.priced > data.requests ||
      (data.priced === 0) !== (data.cost === 0)
    )
      return null;
    return data;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function memory(text) {
  const match = /^([\d.]+)(B|KiB|MiB|GiB|TiB)$/.exec(text.trim());
  if (!match) return NaN;
  return Number(match[1]) * 1024 ** (['B', 'KiB', 'MiB', 'GiB', 'TiB'].indexOf(match[2]) - 2);
}

export async function collectStats(root, rows, run = docker) {
  const options = { timeout: 10000, maxBuffer: 1024 * 1024, encoding: 'utf8' };
  const projects = new Map(rows.map((row) => [compose(root, row).name, row.id]));
  const containers = new Map();
  const stats = new Map();
  const { stdout } = await run(
    'docker',
    [
      'ps',
      '--filter',
      'label=com.docker.compose.service=proxy',
      '--format',
      '{{.ID}} {{.Label "com.docker.compose.project"}}',
    ],
    options,
  );
  for (const line of stdout.split('\n')) {
    const [cid, project] = line.trim().split(' ');
    if (projects.has(project) && /^[0-9a-f]{12}$/.test(cid))
      containers.set(cid, projects.get(project));
  }
  if (!containers.size) return stats;
  const result = await run(
    'docker',
    [
      'stats',
      '--no-stream',
      '--format',
      '{{.ID}}\t{{.CPUPerc}}\t{{.MemUsage}}',
      ...containers.keys(),
    ],
    options,
  );
  for (const line of result.stdout.split('\n')) {
    const [cid, cpu, mem] = line.split('\t');
    const id = containers.get(cid);
    if (!id || !mem || !/^[\d.]+%$/.test(cpu)) continue;
    const cpuPct = Number(cpu.slice(0, -1));
    const [usedMiB, limitMiB] = mem.split('/').map(memory);
    if ([cpuPct, usedMiB, limitMiB].every(Number.isFinite) && limitMiB > 0)
      stats.set(id, { cpuPct, usedMiB, limitMiB });
  }
  return stats;
}

function sampleState(team, id, live, failed) {
  if (team.demo) return team.demoState(id);
  try {
    const dir = join(team.root, id);
    if (!lstatSync(dir).isDirectory()) return 'unknown';
    if (lstatSync(join(dir, '.disabled'), { throwIfNoEntry: false }))
      return live ? 'stop-pending' : 'marked';
    if (live) return 'running';
    return failed ? 'unavailable' : 'absent';
  } catch (error) {
    return error.code === 'ENOENT' && !live ? 'unprovisioned' : 'unknown';
  }
}

function sample(team, row, now) {
  const state = team.demoState(row.id);
  if (state === 'unprovisioned') return {};
  const api = row.mode === 'api-key';
  const usage = {
    at: now,
    requests: api ? 348 : 126,
    tokens: api ? 2345200 : 810640,
    priced: api ? 348 : 0,
    cost: api ? 84.65 : 0,
  };
  const live =
    state === 'running'
      ? {
          cpuPct: api ? 62 : 23,
          usedMiB: Math.round(row.memoryMiB * (api ? 0.68 : 0.32)),
          limitMiB: row.memoryMiB,
        }
      : null;
  return { usage, live };
}

export function overview(rows, host) {
  const sum = (get) => rows.reduce((total, r) => total + get(r), 0);
  const allocatedCpu = sum((r) => r.cpus),
    allocatedMiB = sum((r) => r.memoryMiB);
  return {
    ...host,
    allocatedCpu,
    allocatedMiB,
    seats: Math.max(
      0,
      Math.floor(Math.min(host.cores - allocatedCpu, (host.totalMiB - allocatedMiB) / 2048)),
    ),
    over: allocatedCpu > host.cores || allocatedMiB > host.totalMiB,
  };
}

export function createMonitor(team, access, collect = collectStats) {
  let cache;
  async function stats(rows, version, now) {
    if (!cache || cache.version !== version || now - cache.at > 10000) {
      cache = { version, at: now, promise: collect(team.root, rows).catch(() => null) };
    }
    return cache.promise;
  }
  return async (actor) => {
    const { rows, version } = team.list();
    const own = actor.role === 'employee';
    const selected = own
      ? rows.filter((r) => (actor.workspaces ?? [actor.workspace]).includes(r.id))
      : rows;
    const local = rows.filter((r) => !r.server);
    const metrics =
      team.demo || own || !local.length ? undefined : await stats(local, version, Date.now());
    const at = Date.now();
    const host = own
      ? undefined
      : overview(
          local,
          team.demo
            ? { cores: 8, totalMiB: 16384, freeMiB: 9130 }
            : {
                cores: availableParallelism(),
                totalMiB: Math.floor(totalmem() / 2 ** 20),
                freeMiB: Math.floor(freemem() / 2 ** 20),
              },
        );
    const budgets = await access.budgets();
    const items = selected.map((row) => {
      const { id, mode } = row;
      const { usage, live } = team.demo
        ? sample(team, row, at)
        : row.server
          ? {}
          : { usage: readUsage(team.root, id, at), live: metrics?.get(id) };
      const budget = mode === 'api-key' ? (budgets.get(id) ?? { cents: null, revision: 0 }) : null;
      const cost = mode === 'api-key' && usage?.priced ? usage.cost : null;
      const stale = !!usage && at - usage.at > 180000;
      const partial = mode === 'api-key' && !!usage && usage.priced < usage.requests;
      const ratio =
        budget?.cents && cost !== null ? Math.round(cost * 1e6) / (budget.cents * 10000) : null;
      const alert = ratio >= 1 ? 'over' : ratio >= 0.8 ? 'near' : null;
      return {
        id,
        mode,
        requests: usage?.requests ?? null,
        tokens: usage?.tokens ?? null,
        cost,
        partial,
        stale,
        updated: usage?.at ?? null,
        budget,
        alert,
        state: own
          ? undefined
          : row.server && !team.demo
            ? 'unavailable'
            : sampleState(team, id, live, metrics === null),
        live: own ? undefined : (live ?? null),
      };
    });
    return {
      at,
      month: monthOf(at),
      host,
      items,
      version: own ? undefined : version,
      unavailable: own ? undefined : metrics === null,
    };
  };
}
