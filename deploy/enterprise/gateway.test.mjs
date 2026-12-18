import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { WebSocket, WebSocketServer } from 'ws';
import { plan, compose } from './runtime.mjs';
import { gateways } from './gateway.mjs';
import { certificate } from './tls.mjs';

const manifest = () =>
  JSON.parse(readFileSync(new URL('workspaces.example.json', import.meta.url)));
test('shared certificate routes are opt-in for existing manifests and reserve a unique port', () => {
  const data = manifest();
  assert.equal(plan(data)[0].host, 'alice.ai.example.com');
  for (const port of [18001, 18002, 17890, 15432, 65536, 443]) {
    data.employees[0].httpsPort = port;
    assert.throws(() => plan(data));
  }
  data.employees[0].httpsPort = 28001;
  const [row] = plan(data);
  assert.equal(row.host, 'ai.example.com:28001');
  const { relay, proxy } = compose('/srv/test', row).services;
  assert.ok(!relay.ports);
  assert.ok(relay.volumes.some((path) => path.includes('/gateway:/run/cctun')));
  assert.ok(!proxy.volumes.join().includes('gateway'));
  data.employees[1].httpsPort = 28001;
  assert.throws(() => plan(data));
});
async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
test(
  'one certificate serves isolated HTTPS and WSS over a private workspace socket',
  { skip: process.platform === 'win32', timeout: 15000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'cc-gw-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const domain = 'ai.example.com';
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '2',
        '-subj',
        '/CN=' + domain,
        '-keyout',
        join(root, 'privkey.pem'),
        '-out',
        join(root, 'fullchain.pem'),
      ],
      { stdio: 'pipe' },
    );
    const tls = certificate(root, domain);
    const port = await freePort();
    const row = { id: 'alice', host: `${domain}:${port}`, httpsPort: port };
    const dir = join(root, 'alice');
    mkdirSync(join(dir, 'gateway'), { recursive: true });
    writeFileSync(join(dir, 'workspace.json'), JSON.stringify(row));
    const backend = createServer((req, res) => {
      res.setHeader('set-cookie', [
        'cc_web_test=value; HttpOnly; Secure; Path=/; SameSite=Strict',
        'other=private',
      ]);
      res.end(JSON.stringify({ url: req.url, headers: req.headers }));
    });
    const wsServer = new WebSocketServer({ server: backend });
    wsServer.on('connection', (socket) => socket.on('message', (message) => socket.send(message)));
    backend.listen(join(dir, 'gateway', 'web.sock'));
    await once(backend, 'listening');
    t.after(() => {
      backend.close();
      wsServer.close();
    });
    const gateway = gateways({ root }, { domain, tls });
    t.after(gateway.close);
    await gateway.reconcile([row]);
    assert.ok(gateway.ready('alice'));
    const options = {
      hostname: '127.0.0.1',
      port,
      servername: domain,
      ca: tls.cert,
      headers: {
        host: row.host,
        origin: `https://${row.host}`,
        cookie:
          '__Host-cctun-alice-cc_web_test=alice; __Host-cctun-bob-cc_web_test=bob; admin=other',
        'x-real-ip': '192.0.2.1',
      },
    };
    async function get(host = row.host) {
      const req = request({
        ...options,
        path: '/login?a=b',
        headers: { ...options.headers, host },
      });
      req.end();
      const [response] = await once(req, 'response');
      let body = '';
      for await (const chunk of response) body += chunk;
      return { body, code: response.statusCode, cookies: response.headers['set-cookie'] };
    }
    assert.equal((await get('another.example.com')).code, 403);
    const result = await get();
    assert.equal(result.code, 200);
    const { headers, url } = JSON.parse(result.body);
    assert.equal(url, '/login?a=b');
    assert.equal(headers.cookie, 'cc_web_test=alice');
    assert.equal(headers.host, row.host);
    assert.equal(headers['x-real-ip'], '127.0.0.1');
    assert.deepEqual(result.cookies, [
      '__Host-cctun-alice-cc_web_test=value; HttpOnly; Secure; Path=/; SameSite=Strict',
    ]);
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, options);
    await once(ws, 'open');
    ws.send('echo');
    assert.equal((await once(ws, 'message'))[0].toString(), 'echo');
    ws.close();
    await once(ws, 'close');
    writeFileSync(join(dir, '.disabled'), 'disabled');
    assert.equal((await get()).code, 503);
    await gateway.reconcile([]);
    assert.equal(gateway.ready('alice'), false);
    const occupied = createServer().listen(port, '0.0.0.0');
    await once(occupied, 'listening');
    try {
      await gateway.reconcile([row]);
      assert.ok(!gateway.ready('alice'));
    } finally {
      await new Promise((done) => occupied.close(done));
    }
    await gateway.reconcile([row]);
    assert.ok(gateway.ready('alice'));
  },
);
