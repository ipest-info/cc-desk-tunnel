import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { z } from 'zod';
import { workspaceIdSchema } from '../../packages/protocol/src/workspace.ts';
import { employee, template, plan, preview, operate, lockManifest } from './runtime.mjs';

const change = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('assign'),
    id: workspaceIdSchema,
    employees: z.array(workspaceIdSchema).min(1).max(500),
  }),
  z.strictObject({ kind: z.literal('toggle'), id: workspaceIdSchema, disabled: z.boolean() }),
  z.strictObject({ kind: z.literal('add'), employee }),
  z.strictObject({ kind: z.literal('edit'), employee }),
  z.strictObject({
    kind: z.literal('network'),
    id: workspaceIdSchema,
    create: z.boolean(),
    network: template.omit({ disabled: true }).extend({ keepProxy: z.boolean().optional() }),
  }),
]);
export class TeamError extends Error {}
const fail = (code) => {
  throw new TeamError(code);
};
const revision = (raw) => createHash('sha256').update(raw).digest('hex');

// The editable file is selected by the local administrator at launch, never by a request.
// Demo edits live for the lifetime of the server and never touch Docker or the source file.
export function createTeam({ file, root, demo = false, run = operate }) {
  const path = resolve(file);
  function read() {
    if (!lstatSync(path).isFile()) fail('file');
    const raw = readFileSync(path, 'utf8');
    const data = JSON.parse(raw);
    const rows = plan(data);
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
    if (version !== current.version || (!demo && read().version !== version)) fail('stale');
  }
  function acquire() {
    if (demo) return;
    try {
      return lockManifest(path);
    } catch (error) {
      fail(error.code === 'EEXIST' ? 'busy' : 'file');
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
      let id;
      if (edit.kind === 'assign' || edit.kind === 'toggle') {
        id = edit.id;
        if (!Object.hasOwn(data.networks, id)) fail('invalid');
        const network = data.networks[id];
        if (edit.kind === 'assign') {
          const selected = new Set(edit.employees);
          const members = data.employees.filter((person) => selected.has(person.id));
          if (network.disabled || members.length !== edit.employees.length) fail('invalid');
          for (const person of members) person.network = id;
        } else if (edit.disabled) {
          if (data.employees.some((person) => person.network === id)) fail('assigned');
          if (!Object.entries(data.networks).some(([key, n]) => key !== id && !n.disabled))
            fail('last-network');
          network.disabled = true;
        } else delete network.disabled;
      } else if (edit.kind === 'network') {
        id = edit.id;
        const exists = Object.hasOwn(data.networks, id);
        if (exists === edit.create) fail('duplicate');
        const { keepProxy, ...network } = edit.network;
        if (keepProxy) {
          if (!exists || network.proxy || !data.networks[id].proxy) fail('invalid');
          network.proxy = data.networks[id].proxy;
        }
        if (exists && data.networks[id].disabled) network.disabled = true;
        data.networks[id] = network;
      } else {
        const person = edit.employee;
        id = person.id;
        const index = data.employees.findIndex((item) => item.id === id);
        if (id === 'keys' || (edit.kind === 'add') !== (index === -1)) fail('duplicate');
        if (data.employees.some((item) => item.id !== id && item.port === person.port))
          fail('port');
        if (index === -1) data.employees.push(person);
        else {
          const old = data.employees[index];
          if (person.port !== old.port || person.mode !== old.mode) fail('immutable');
          data.employees[index] = person;
        }
      }
      let rows;
      try {
        rows = plan(data);
      } catch {
        fail('invalid');
      }
      await beforeSave?.(
        edit.kind === 'toggle' ? (edit.disabled ? 'disableNetwork' : 'enableNetwork') : edit.kind,
        id,
        edit.employees,
      );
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
      current = { data, rows, version: revision(raw) };
      return list();
    } finally {
      release?.();
    }
  }
  async function execute(id, op, version) {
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
    let result;
    if (demo) {
      const active = deployments.get(id);
      const changed = !!active && !isDeepStrictEqual(row, active.row);
      if (op === 'apply' && !active) deployments.set(id, { row, paused: false });
      else if (op === 'stop' && active) active.paused = true;
      else if (op === 'enable' && active?.paused && !changed) active.paused = false;
      else if (op === 'sync' && active?.paused) active.row = row;
      else if (op === 'check' && active && !active.paused)
        result = { status: 'reachable', http: 200 };
      else if (op !== 'status' && (op !== 'apply' || (changed && !active?.paused))) fail('state');
      const after = deployments.get(id);
      result ??= { status: !after ? 'unprovisioned' : after.paused ? 'disabled' : 'healthy' };
      result.changed = changed && op !== 'sync';
    } else {
      [result] = await run(root, [row], op);
    }
    return [result];
  }
  function demoState(id) {
    const entry = deployments.get(id);
    return !entry ? 'unprovisioned' : entry.paused ? 'disabled' : 'running';
  }
  return { file: path, root, demo, demoState, list, update, execute };
}
