import { randomBytes } from 'node:crypto';
import { CustomerError, customerSummary, serviceDate } from './fleet-customers.mjs';
import { z } from 'zod';
import { once } from 'node:events';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism, totalmem } from 'node:os';
import { reportNode, startReceiver } from './fleet-reporting.mjs';
import { initNode, openFleet, signReport } from './fleet-store.mjs';

// The provider process never loads the workspace runtime or opens a team manifest.
export async function sampleNode(file, root, collect) {
  const { plan } = await import('./runtime.mjs');
  const { collectStats, overview } = await import('./monitor.mjs');
  // The console saves workspaces still waiting for proxy credentials; they must not stop the report.
  // Rows on other SSH servers use those hosts' capacity, not this node's.
  const rows = plan(JSON.parse(readFileSync(file, 'utf8')), { legacy: true }).filter(
    (row) => !row.server,
  );
  const { allocatedCpu, allocatedMiB, cores, totalMiB } = overview(rows, {
    cores: availableParallelism(),
    totalMiB: Math.floor(totalmem() / 2 ** 20),
  });
  let sampled = null;
  try {
    sampled = rows.length ? (await (collect ?? collectStats)(root, rows)).size : 0;
  } catch {
    // A failed sample is different from a successful sample with no containers.
  }
  return { workspaces: rows.length, sampled, cores, totalMiB, allocatedCpu, allocatedMiB };
}

export function demoNodes(now) {
  return [
    ['northwind', 'east-01', 12, 12, 16, 32, 24, 0.5, 0.5],
    ['northwind', 'east-02', 6, 5, 8, 16, 14, 4, 4],
    ['cedar', 'east-01', 10, 10, 8, 16, 20, 1, 1],
    ['cedar', 'west-02', 4, 4, 8, 16, 8, 43, 43],
    ['orchid', 'north-01', 8, 8, 16, 32, 16, 3],
    ['orchid', 'north-02'],
  ].map(([tenant, node, workspaces, sampled, cores, ram, used, age, heartbeat]) => ({
    tenant,
    node,
    revoked: false,
    lastPushAt: heartbeat ? now - heartbeat * 60000 : null,
    metrics: age
      ? {
          format: heartbeat ? 'cctun-heartbeat-v1' : 'cctun-node-v1',
          at: now - age * 60000,
          workspaces,
          sampled,
          cores,
          allocatedCpu: workspaces,
          totalMiB: ram * 1024,
          allocatedMiB: used * 1024,
        }
      : null,
  }));
}

function seedCustomers(store) {
  const now = Date.now();
  for (const [tenant, name, contact, seats, days] of [
    ['northwind', '北风科技', '林经理', 25, 90],
    ['cedar', '杉木设计', '周主管', 8, 7],
    ['orchid', '兰庭数字', '陈经理', 12, -3],
  ])
    store.saveCustomer({
      tenant,
      name,
      contact,
      seats,
      expires: serviceDate(now + days * 86400000),
      revision: null,
    });
  for (const row of demoNodes(now))
    store.register(row.tenant, row.node, randomBytes(32).toString('base64url'), 'console');
}

const nodeChange = z.strictObject({
  tenant: z.string(),
  node: z.string(),
  key: z.string().optional(),
});
export async function startFleet(store, tenant, manage = false) {
  const demo = !store;
  const token = demo ? '' : randomBytes(32).toString('hex');
  if (tenant !== undefined && (demo || manage || !store.list(tenant).length))
    throw new Error('Unknown tenant');
  if (demo) {
    store = openFleet();
    seedCustomers(store);
    manage = true;
  }
  function snapshot() {
    const now = Date.now();
    let rows = store.list(tenant);
    if (demo) {
      const examples = demoNodes(now);
      rows = rows.map((row) =>
        row.revoked
          ? row
          : (examples.find((r) => r.tenant === row.tenant && r.node === row.node) ?? row),
      );
    }
    return {
      demo,
      manage,
      now,
      rows,
      customers: manage ? customerSummary(store.customers(), rows, now) : undefined,
      events: manage ? store.events() : undefined,
    };
  }
  const assets = new Map(
    [
      ['/', 'fleet.html', 'text/html'],
      ['/fleet.js', 'fleet.js', 'text/javascript'],
      ['/customers.js', 'customers.js', 'text/javascript'],
      ['/customers.css', 'customers.css', 'text/css'],
      ['/admin.css', 'admin.css', 'text/css'],
    ].map(([url, file, type]) => [
      url,
      { type, body: readFileSync(new URL(file, import.meta.url)) },
    ]),
  );
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'",
    );
    const fail = (code) => {
      res.writeHead(code);
      res.end();
    };
    const host = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== host) return fail(403);
    const asset = assets.get(req.url === '/customers' ? '/' : req.url);
    if (req.method === 'GET' && asset) {
      res.writeHead(200, { 'Content-Type': `${asset.type}; charset=utf-8` });
      return res.end(asset.body);
    }
    if (token && req.headers.authorization !== 'Bearer ' + token) return fail(401);
    const json = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'GET') return req.url === '/nodes' ? json(200, snapshot()) : fail(404);
      if (!manage || req.method !== 'POST' || req.headers.origin !== `http://${host}`)
        return fail(403);
      if (!['/customer', '/registration', '/revoke'].includes(req.url)) return fail(404);
      if (req.headers['content-type'] !== 'application/json') return fail(415);
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 4096) return fail(413);
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (req.url === '/customer') store.saveCustomer(input);
      else {
        const { tenant: owner, node, key } = nodeChange.parse(input);
        if (req.url === '/registration')
          store.register(
            owner,
            node,
            demo ? randomBytes(32).toString('base64url') : key,
            'console',
          );
        else store.revoke(owner, node, 'console');
      }
      return json(200, snapshot());
    } catch (error) {
      if (error instanceof CustomerError) return json(409, { error: error.message });
      if (error instanceof SyntaxError || error instanceof z.ZodError)
        return json(400, { error: 'invalid' });
      return fail(500);
    }
  });
  server.once('close', () => store?.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}/${manage && !demo ? 'customers' : ''}${token ? '#' + token : ''}`,
  };
}

async function main([action, dir, ...args]) {
  const usage =
    'fleet demo | init-node DIR TENANT NODE | export DIR MANIFEST OUTPUT | register DB_DIR TENANT NODE PUBLIC_KEY | import DB_DIR REPORT | revoke DB_DIR TENANT NODE | manage DB_DIR | view DB_DIR [TENANT] | receive DB_DIR PORT | push|watch DIR MANIFEST ORIGIN';
  if (action === 'demo' && !dir) return console.log((await startFleet()).url);
  const counts = {
    'init-node': [2],
    export: [2],
    register: [3],
    import: [1],
    revoke: [2],
    view: [0, 1],
    manage: [0],
    receive: [1],
    push: [2],
    watch: [2],
  };
  if (!dir || !Object.hasOwn(counts, action) || !counts[action].includes(args.length))
    throw new Error(usage);
  if (action === 'init-node') return console.log(initNode(dir, ...args));
  const sample = () =>
    sampleNode(args[0], process.env.CCTUN_WORKSPACE_ROOT ?? '/srv/cctun-workspaces');
  if (action === 'push' || action === 'watch') {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await reportNode({
        dir,
        sample,
        origin: args[1],
        repeat: action === 'watch',
        signal: controller.signal,
      });
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
    return;
  }
  if (action === 'export') {
    const metrics = await sample();
    writeFileSync(args[1], JSON.stringify(signReport(dir, metrics)) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    return;
  }
  const store = openFleet(dir);
  let serving = false;
  try {
    if (action === 'register') store.register(...args);
    if (action === 'revoke') store.revoke(...args);
    if (action === 'import') {
      const info = lstatSync(args[0]);
      if (!info.isFile() || info.size > 4096) throw new Error('Expected a report file up to 4 KiB');
      store.ingest(JSON.parse(readFileSync(args[0], 'utf8')));
    }
    if (action === 'receive') {
      if (!/^\d{1,5}$/.test(args[0]) || Number(args[0]) < 1024 || Number(args[0]) > 65535)
        throw new Error('Supply a port from 1024 to 65535');
      const { origin } = await startReceiver(store, Number(args[0]));
      serving = true;
      console.log('Local report receiver:', origin);
    }
    if (action === 'view' || action === 'manage') {
      const { url } = await startFleet(store, args[0], action === 'manage');
      serving = true;
      console.log('Open privately on this machine:', url);
    }
  } finally {
    if (!serving) store.close();
  }
}
if (import.meta.main)
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      error instanceof SyntaxError || error.name === 'ZodError'
        ? 'Invalid node identity or report'
        : error.message,
    );
    process.exitCode = 1;
  });
