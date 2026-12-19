import { createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { customerRegistry } from './fleet-customers.mjs';
import { workspaceIdSchema as id } from '../../packages/protocol/src/workspace.ts';

const fileFormat = 'cctun-node-v1';
const pushFormat = 'cctun-heartbeat-v1';
export class ReportError extends Error {}

const address = z.strictObject({ tenant: id, node: id });
const count = z.int().min(0).max(500);
const payload = address
  .extend({
    format: z.enum([fileFormat, pushFormat]),
    at: z.int().positive(),
    workspaces: count,
    sampled: count.nullable(),
    cores: z.int().positive().max(65536),
    allocatedCpu: z.number().nonnegative().max(16000),
    totalMiB: z
      .int()
      .positive()
      .max(2 ** 40),
    allocatedMiB: z
      .int()
      .nonnegative()
      .max(500 * 65536),
  })
  .refine((r) => r.sampled === null || r.sampled <= r.workspaces);
const packet = z.strictObject({ data: payload, signature: z.string().regex(/^[\w-]{86}$/) });
const encode = (data) => Buffer.from(JSON.stringify(data));

function privateDir(dir) {
  const info = lstatSync(dir);
  if (
    !info.isDirectory() ||
    (process.platform !== 'win32' && (info.mode & 0o077 || info.uid !== process.getuid()))
  )
    throw new Error('Use a private directory owned by this user (0700)');
}

export function initNode(dir, tenant, node) {
  const identity = address.parse({ tenant, node });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'node.key'), privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    mode: 0o600,
    flag: 'wx',
  });
  writeFileSync(join(dir, 'identity.local.json'), encode(identity), { mode: 0o600, flag: 'wx' });
  return publicKey.export({ format: 'jwk' }).x;
}

export function signReport(dir, metrics, at = Date.now()) {
  return signSummary(dir, metrics, at, fileFormat);
}

export function signHeartbeat(dir, metrics, at = Date.now()) {
  return signSummary(dir, metrics, at, pushFormat);
}

function signSummary(dir, metrics, at, format) {
  privateDir(dir);
  const identity = address.parse(
    JSON.parse(readFileSync(join(dir, 'identity.local.json'), 'utf8')),
  );
  const keyFile = join(dir, 'node.key');
  const info = lstatSync(keyFile);
  if (!info.isFile() || info.nlink !== 1 || (process.platform !== 'win32' && info.mode & 0o077))
    throw new Error('Node signing key must be private');
  const data = payload.parse({ ...metrics, ...identity, format, at });
  return { data, signature: sign(null, encode(data), readFileSync(keyFile)).toString('base64url') };
}

export function openFleet(dir) {
  if (dir) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    privateDir(dir);
  }
  const db = new DatabaseSync(dir ? join(dir, 'fleet.console.sqlite') : ':memory:');
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS nodes(
      tenant TEXT NOT NULL, node TEXT NOT NULL, public_key TEXT NOT NULL UNIQUE,
      revoked INTEGER NOT NULL DEFAULT 0, sampled_at INTEGER NOT NULL DEFAULT 0,
      summary TEXT, last_push_at INTEGER, PRIMARY KEY(tenant,node));`);
  // Offline-only databases have no receipt timestamp. Preserve their existing summaries.
  try {
    db.exec('BEGIN IMMEDIATE');
    if (
      !db
        .prepare('PRAGMA table_info(nodes)')
        .all()
        .some((column) => column.name === 'last_push_at')
    )
      db.exec('ALTER TABLE nodes ADD COLUMN last_push_at INTEGER');
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }
  function accept(input, now, format) {
    const { data, signature } = packet.parse(input);
    if (data.format !== format) throw new ReportError('Unexpected report format');
    const live = format === pushFormat;
    const { tenant, node, at } = data;
    if (now - at > (live ? 90000 : 86400000) || at > now + 60000)
      throw new ReportError('Report outside allowed time window');
    const record = db
      .prepare('SELECT public_key FROM nodes WHERE tenant=? AND node=? AND revoked=0')
      .get(tenant, node);
    if (!record) throw new ReportError('No active registration');
    const key = createPublicKey({
      format: 'jwk',
      key: { kty: 'OKP', crv: 'Ed25519', x: record.public_key },
    });
    const sig = Buffer.from(signature, 'base64url');
    if (sig.toString('base64url') !== signature || !verify(null, encode(data), key, sig))
      throw new ReportError('Invalid signature');
    // A concurrent newer import or revocation wins even after verification.
    const result = db
      .prepare(
        `UPDATE nodes SET sampled_at=?, summary=?, last_push_at=coalesce(?, last_push_at) WHERE tenant=? AND node=?
        AND public_key=? AND revoked=0 AND sampled_at<?`,
      )
      .run(at, JSON.stringify(data), live ? now : null, tenant, node, record.public_key, at);
    if (!result.changes) throw new ReportError('Stale or duplicate report');
  }
  return {
    ...customerRegistry(db),
    ingest: (input, now = Date.now()) => accept(input, now, fileFormat),
    receive: (input, now = Date.now()) => accept(input, now, pushFormat),
    list(tenant) {
      const query = 'SELECT tenant,node,revoked,summary,last_push_at FROM nodes';
      const rows =
        tenant === undefined
          ? db.prepare(query + ' ORDER BY tenant,node').all()
          : db.prepare(query + ' WHERE tenant=? ORDER BY node').all(id.parse(tenant));
      return rows.map((row) => ({
        tenant: row.tenant,
        node: row.node,
        revoked: !!row.revoked,
        lastPushAt: row.last_push_at,
        metrics: row.summary ? payload.parse(JSON.parse(row.summary)) : null,
      }));
    },
    close: () => db.close(),
  };
}
