import { z } from 'zod';
import { workspaceIdSchema as id } from '../../packages/protocol/src/workspace.ts';

export class CustomerError extends Error {}
const label = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N} ._·&()（）-]+$/u);
const profile = z.strictObject({
  tenant: id,
  name: label,
  contact: z.union([label, z.literal('')]),
  seats: z.int().min(1).max(1000000),
  expires: z.iso.date().refine((date) => date >= '2000-01-01'),
  revision: z.int().nonnegative().nullable(),
});
const day = 86400000;
export function serviceDate(now) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

export function customerSummary(profiles, rows, now) {
  const groups = Map.groupBy(
    rows.filter((row) => !row.revoked),
    (row) => row.tenant,
  );
  const today = Date.parse(serviceDate(now));
  return profiles.map((customer) => {
    const nodes = groups.get(customer.tenant) ?? [];
    const recent = nodes.filter((row) => row.metrics && now - row.metrics.at <= 900000);
    const used = recent.reduce((n, row) => n + row.metrics.workspaces, 0);
    const missing = nodes.length - recent.length;
    const days = customer.expires ? (Date.parse(customer.expires) - today) / day : null;
    const status = days === null ? 'unset' : days < 0 ? 'expired' : days <= 14 ? 'due' : 'active';
    return {
      ...customer,
      days,
      status,
      nodes: nodes.length,
      missing,
      used,
      over: customer.seats !== null && used > customer.seats,
    };
  });
}

export function customerRegistry(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS customers(
    tenant TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '',
    seats INTEGER, expires TEXT, revision INTEGER NOT NULL DEFAULT 0);
    INSERT OR IGNORE INTO customers(tenant,name) SELECT DISTINCT tenant,tenant FROM nodes;
    CREATE TABLE IF NOT EXISTS fleet_events(
      seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, tenant TEXT NOT NULL, action TEXT NOT NULL,
      node TEXT, seats INTEGER, expires TEXT, source TEXT NOT NULL);`);
  function update(change) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function event(action, tenant, source, node = null, seats = null, expires = null) {
    db.prepare(
      'INSERT INTO fleet_events(at,tenant,action,node,seats,expires,source) VALUES(?,?,?,?,?,?,?)',
    ).run(Date.now(), tenant, action, node, seats, expires, source);
  }
  function saveCustomer(input) {
    const { tenant, name, contact, seats, expires, revision } = profile.parse(input);
    update(() => {
      const old = db.prepare('SELECT revision FROM customers WHERE tenant=?').get(tenant);
      if (old && revision === null) throw new CustomerError('duplicate');
      if ((old?.revision ?? null) !== revision) throw new CustomerError('stale');
      db.prepare(
        `INSERT INTO customers(tenant,name,contact,seats,expires,revision) VALUES(?,?,?,?,?,1)
        ON CONFLICT(tenant) DO UPDATE SET name=excluded.name, contact=excluded.contact,
        seats=excluded.seats, expires=excluded.expires, revision=customers.revision+1`,
      ).run(tenant, name, contact, seats, expires);
      event(old?.revision ? 'edit' : 'create', tenant, 'console', null, seats, expires);
    });
  }
  function register(tenant, node, key, source = 'cli') {
    id.parse(tenant);
    id.parse(node);
    if (
      typeof key !== 'string' ||
      !/^[\w-]{43}$/.test(key) ||
      Buffer.from(key, 'base64url').toString('base64url') !== key
    )
      throw new CustomerError('invalid-key');
    update(() => {
      if (source === 'cli')
        db.prepare('INSERT OR IGNORE INTO customers(tenant,name) VALUES(?,?)').run(tenant, tenant);
      else if (!db.prepare('SELECT 1 FROM customers WHERE tenant=?').get(tenant))
        throw new CustomerError('missing');
      const added = db
        .prepare('INSERT OR IGNORE INTO nodes(tenant,node,public_key) VALUES(?,?,?)')
        .run(tenant, node, key);
      if (!added.changes) throw new CustomerError('duplicate');
      event('register', tenant, source, node);
    });
  }
  function revoke(tenant, node, source = 'cli') {
    id.parse(tenant);
    id.parse(node);
    update(() => {
      const result = db
        .prepare(
          'UPDATE nodes SET revoked=1, summary=NULL, last_push_at=NULL WHERE tenant=? AND node=? AND revoked=0',
        )
        .run(tenant, node);
      if (!result.changes) throw new CustomerError('No active registration');
      event('revoke', tenant, source, node);
    });
  }
  return {
    saveCustomer,
    register,
    revoke,
    customers: () =>
      db
        .prepare('SELECT tenant,name,contact,seats,expires,revision FROM customers ORDER BY tenant')
        .all(),
    events: () =>
      db
        .prepare(
          'SELECT at,tenant,action,node,seats,expires,source FROM fleet_events ORDER BY seq DESC LIMIT 100',
        )
        .all(),
  };
}
