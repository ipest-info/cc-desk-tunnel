import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { z } from 'zod';
import { workspaceIdSchema } from '../../packages/protocol/src/workspace.ts';
import {
  employee,
  template,
  plan,
  preview,
  proxyOrigin,
  operate,
  lockManifest,
  connectionToken,
} from './runtime.mjs';
import { retireProxy, saveProxy, loadProxy, proxyCredentials } from './proxy-auth.mjs';
import { serverRegistry } from './servers.mjs';

const change = z.strictObject({
  kind: z.enum(['add', 'edit']),
  employee: employee.omit({ network: true }),
  network: template
    .omit({ disabled: true, proxyAuth: true })
    .extend({
      reuseFrom: workspaceIdSchema.optional(),
      keepProxy: z.boolean().optional(),
      auth: z.unknown().optional(),
    }),
});
export class TeamError extends Error {}
const fail = (code) => {
  throw new TeamError(code);
};
const revision = (raw) => createHash('sha256').update(raw).digest('hex');

// The editable file is selected by the local administrator at launch, never by a request.
// Demo edits live for the lifetime of the server and never touch Docker or the source file.
export function createTeam({
  file,
  root,
  demo = false,
  run = operate,
  servers = serverRegistry(root, demo),
}) {
  const path = resolve(file);
  function read() {
    if (!lstatSync(path).isFile()) fail('file');
    const raw = readFileSync(path, 'utf8');
    const data = JSON.parse(raw);
    const rows = plan(data, { legacy: true });
    if (!demo)
      for (const row of rows) {
        if (row.blocked) continue;
        try {
          loadProxy(root, row);
        } catch {
          row.blocked = true;
        }
      }
    return { data, rows, version: revision(raw) };
  }
  let current = read();
  const deployments = new Map();
  if (demo) for (const row of current.rows) deployments.set(row.id, { row, paused: false });
  function list() {
    if (!demo) current = read();
    const { data, rows, version } = current;
    return {
      rows: preview(rows),
      version,
      demo,
      preview: false,
      domain: data.domain,
      networks: Object.entries(data.networks).map(([id, n]) => ({
        id,
        proxied: !!n.proxy,
        protocol: n.proxy?.split(':')[0].toUpperCase(),
        disabled: !!n.disabled,
        browserProxy: n.browserProxy,
      })),
    };
  }
  function verify(version) {
    if (version !== current.version || (!demo && revision(readFileSync(path, 'utf8')) !== version))
      fail('stale');
  }
  function acquire() {
    if (demo) return;
    try {
      return lockManifest(path);
    } catch (error) {
      fail(error.code === 'EEXIST' ? 'busy' : 'file');
    }
  }
  function publish(version, data, rows, index) {
    const raw = JSON.stringify(data, null, 2) + '\n';
    if (!demo) {
      const tmp = path + '.' + randomBytes(10).toString('hex') + '.tmp';
      try {
        writeFileSync(tmp, raw, { mode: 0o600, flag: 'wx', flush: true });
        verify(version);
        renameSync(tmp, path);
      } finally {
        rmSync(tmp, { force: true });
      }
    }

    const previous = current.rows[index];
    if (!demo && previous?.proxyAuth && !rows.some((row) => row.proxyAuth === previous.proxyAuth))
      retireProxy(root, previous);
    current = { data, rows, version: revision(raw) };
  }
  function proxyCount(version, input) {
    verify(version);
    const parsed = z
      .strictObject({
        id: workspaceIdSchema.optional(),
        proxy: template.shape.proxy,
        reuseFrom: workspaceIdSchema.optional(),
      })
      .safeParse(input);
    if (!parsed.success) fail('invalid');
    const { id, proxy, reuseFrom } = parsed.data;
    if (!!proxy === !!reuseFrom) fail('invalid');
    const origin = proxyOrigin(proxy ?? current.rows.find((row) => row.id === reuseFrom)?.proxy);
    if (!origin) fail('invalid');
    const matches = current.rows.filter((row) => proxyOrigin(row.proxy) === origin);
    return { current: matches.length, after: 1 + matches.filter((row) => row.id !== id).length };
  }
  async function remove(version, input, cleanup) {
    const parsed = z
      .strictObject({ id: workspaceIdSchema, confirm: workspaceIdSchema })
      .safeParse(input);
    if (!parsed.success || input.id !== input.confirm || typeof cleanup !== 'function')
      fail('invalid');
    const { id } = parsed.data;
    const release = acquire();
    try {
      verify(version);
      const index = current.rows.findIndex((row) => row.id === id);
      if (index < 0) fail('missing');
      const data = structuredClone(current.data);
      const [old] = data.employees.splice(index, 1);
      if (!data.employees.some((row) => row.network === old.network))
        delete data.networks[old.network];
      const rows = plan(data, { legacy: true });
      const [result] = await perform(id, 'remove', version);
      if (result.status !== 'removed')
        fail(
          result.stage === 'stop first'
            ? 'stop first'
            : result.stage === 'server'
              ? 'server'
              : 'remove',
        );
      await cleanup(id);
      publish(version, data, rows, index);
    } finally {
      release?.();
    }
  }
  async function update(version, input, beforeSave) {
    const parsed = change.safeParse(input);
    if (!parsed.success) fail('invalid');
    const edit = parsed.data;
    const release = acquire();
    try {
      verify(version);
      const data = structuredClone(current.data);
      const { id, port, mode, server } = edit.employee;
      const index = data.employees.findIndex((e) => e.id === id);
      const old = data.employees[index];
      if (id === 'keys' || (edit.kind === 'add') !== !old) fail('duplicate');
      if (old && (old.port !== port || old.mode !== mode || old.server !== server))
        fail('immutable');
      if (server && !servers.has(server)) fail('server');
      const { httpsPort } = edit.employee;
      const usedPorts = new Set(
        data.employees.filter((e) => e.id !== id).flatMap((e) => [e.port, e.httpsPort]),
      );
      if (
        usedPorts.has(port) ||
        (httpsPort && (usedPorts.has(httpsPort) || [port, 17890, 15432].includes(httpsPort)))
      )
        fail('port');
      const { keepProxy, reuseFrom, auth: supplied, ...network } = edit.network;
      let auth = supplied;
      if (reuseFrom) {
        if (reuseFrom === id || keepProxy || supplied !== undefined || network.proxy)
          fail('invalid');
        const source = current.rows.find((row) => row.id === reuseFrom);
        if (!source?.proxy || source.blocked) fail('proxy-required');
        network.proxy = source.proxy;
        if (!demo) {
          try {
            auth = loadProxy(root, source);
          } catch {
            fail('proxy-required');
          }
        }
      }
      if (keepProxy) {
        if (!old || network.proxy) fail('invalid');
        const previous = current.rows[index];
        network.proxy = previous.proxy;
        if (auth === undefined) {
          if (previous.blocked) fail('proxy-required');
          network.proxyAuth = previous.proxyAuth;
          if (!demo) {
            try {
              loadProxy(root, previous);
            } catch {
              fail('proxy-required');
            }
          }
        }
      }
      if (!network.proxy) fail('proxy-required');
      const used = data.employees.filter((e) => e.id !== id);
      if (!network.proxyAuth) {
        if (!(demo && reuseFrom) && !proxyCredentials.safeParse(auth).success)
          fail('proxy-required');
        network.proxyAuth = randomBytes(16).toString('hex');
      }
      let key = old?.network ?? id;
      if (used.some((e) => e.network === key)) {
        key = id;
        while (used.some((e) => e.network === key)) key = 'env-' + randomBytes(8).toString('hex');
      }
      const person = { ...edit.employee, network: key };
      if (old) data.employees[index] = person;
      else data.employees.push(person);
      data.networks[key] = network;
      for (const k of Object.keys(data.networks))
        if (!data.employees.some((e) => e.network === k)) delete data.networks[k];
      let rows;
      try {
        rows = plan(data, { legacy: true });
      } catch {
        fail('invalid');
      }
      let pending;
      try {
        if (!demo && auth !== undefined) pending = saveProxy(root, { id, ...network }, auth);
        await beforeSave?.(edit.kind, id);
        publish(version, data, rows, index);
        pending = undefined;
      } finally {
        if (pending) rmSync(pending, { force: true });
      }
      return list();
    } finally {
      release?.();
    }
  }
  async function execute(id, op, version) {
    if (op === 'remove') fail('invalid');
    const release = ['status', 'check'].includes(op) ? undefined : acquire();
    try {
      return await perform(id, op, version);
    } finally {
      release?.();
    }
  }
  async function perform(id, op, version) {
    verify(version);
    const row = current.rows.find((item) => item.id === id);
    if (!row) fail('missing');
    if (row.blocked && !['stop', 'status', 'revoke', 'remove'].includes(op)) fail('proxy-required');
    let result;
    if (demo) {
      const active = deployments.get(id);
      if (op === 'remove') {
        if (active && !active.paused) fail('stop first');
        deployments.delete(id);
        return [{ status: 'removed' }];
      }
      const changed = !!active && !isDeepStrictEqual(row, active.row);
      if (op === 'apply' && !active) deployments.set(id, { row, paused: false });
      else if (op === 'revoke') {
        if (active) active.paused = true;
      } else if (op === 'stop' && active) active.paused = true;
      else if (op === 'enable' && active?.paused && !changed) active.paused = false;
      else if (op === 'sync' && active?.paused) active.row = row;
      else if (op === 'check' && active && !active.paused)
        result = { status: 'reachable', http: 200 };
      else if (op !== 'status' && (op !== 'apply' || (changed && !active?.paused))) fail('state');
      const after = deployments.get(id);
      result ??= { status: !after ? 'unprovisioned' : after.paused ? 'disabled' : 'healthy' };
      result.changed = changed && op !== 'sync';
    } else if (row.server) {
      try {
        result = await servers.run(row, op);
      } catch {
        result = { status: 'failed', stage: 'server' };
      }
    } else {
      [result] = await run(root, [row], op);
    }
    if (row.blocked && op !== 'remove')
      result = { ...result, changed: true, stage: 'proxy-required' };
    return [result];
  }
  function demoState(id) {
    const entry = deployments.get(id);
    return !entry ? 'unprovisioned' : entry.paused ? 'disabled' : 'running';
  }
  async function credentials(id, version) {
    const release = acquire();
    try {
      verify(version);
      const row = current.rows.find((item) => item.id === id);
      if (!row || row.blocked) fail('state');
      if (!demo && row.server) {
        try {
          return await servers.run(row, 'credentials');
        } catch {
          fail('server');
        }
      }
      const [state] = await perform(id, 'status', version);
      if (state.status !== 'healthy' || state.changed) fail('state');
      return { token: demo ? 'DEMO-ONLY' : connectionToken(root, id) };
    } finally {
      release?.();
    }
  }
  return {
    file: path,
    root,
    demo,
    demoState,
    list,
    update,
    remove,
    proxyCount,
    execute,
    credentials,
    servers,
  };
}
