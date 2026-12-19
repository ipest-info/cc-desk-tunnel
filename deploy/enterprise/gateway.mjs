import { createServer } from 'node:https';
import { request } from 'node:http';
import { once } from 'node:events';
import { localChannel } from './channel.mjs';

// Browser cookies span ports. Scope the wire name to one workspace and never pass other
// cookies (including unrelated applications on this domain) to the workspace.
function forward(team, row, req, res, head) {
  const client = req.socket;
  const reject = (code) => {
    if (res && !res.headersSent) res.writeHead(code, { 'cache-control': 'no-store' }).end();
    else if (!res && !client.destroyed)
      client.end(`HTTP/1.1 ${code} Rejected\r\nConnection: close\r\n\r\n`);
    else client.destroy();
  };
  if (
    req.headers.host !== row.host ||
    !req.url.startsWith('/') ||
    (!res && req.headers.upgrade?.toLowerCase() !== 'websocket')
  )
    return reject(403);
  const prefix = `__Host-cctun-${row.id}-`;
  const headers = { ...req.headers };
  for (const key of Object.keys(headers))
    if (
      key.startsWith('x-forwarded-') ||
      [
        'connection',
        'upgrade',
        'cookie',
        'proxy-authorization',
        'proxy-connection',
        'forwarded',
        'transfer-encoding',
        'keep-alive',
        'trailer',
        'te',
      ].includes(key)
    )
      delete headers[key];
  const cookies = (req.headers.cookie || '')
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c.startsWith(prefix + 'cc_web_'))
    .map((c) => c.slice(prefix.length));
  if (cookies.length) headers.cookie = cookies.join('; ');
  headers['x-real-ip'] = client.remoteAddress;
  headers['x-forwarded-proto'] = 'https';
  headers.connection = res ? 'close' : 'Upgrade';
  if (!res) headers.upgrade = 'websocket';
  let upstream, connection;
  try {
    connection = row.server
      ? team.servers.channel(row)
      : localChannel(team.root, row.id, row.httpsPort);
    upstream = request({
      method: req.method,
      path: req.url,
      headers,
      createConnection: () => connection,
    });
  } catch {
    connection?.destroy();
    return reject(503);
  }
  const timer = setTimeout(() => upstream.destroy(), 30000);
  const close = () => {
    clearTimeout(timer);
    upstream.destroy();
  };
  (res || client).once('close', close);
  upstream.on('error', () => {
    clearTimeout(timer);
    reject(502);
  });
  upstream.on('response', (response) => {
    clearTimeout(timer);
    if (!res) {
      response.destroy();
      return reject(response.statusCode >= 400 ? response.statusCode : 502);
    }
    if (response.statusCode < 200 || response.statusCode > 599) {
      response.destroy();
      return reject(502);
    }
    const reply = { ...response.headers };
    for (const key of [
      'connection',
      'transfer-encoding',
      'keep-alive',
      'set-cookie',
      'clear-site-data',
      'alt-svc',
      'strict-transport-security',
    ])
      delete reply[key];
    const cookies = (response.headers['set-cookie'] || [])
      .filter((c) => /^cc_web_\w+=/.test(c) && !/;\s*domain=/i.test(c))
      .map((c) => prefix + c);
    if (cookies.length) reply['set-cookie'] = cookies;
    res.writeHead(response.statusCode, reply);
    response.on('error', () => res.destroy());
    response.pipe(res);
  });
  upstream.on('upgrade', (response, target, rest) => {
    clearTimeout(timer);
    if (res || client.destroyed || response.statusCode !== 101) {
      target.destroy();
      return reject(502);
    }
    const handshake = [
      'HTTP/1.1 101 Switching Protocols',
      'Connection: Upgrade',
      'Upgrade: websocket',
    ];
    for (const name of [
      'sec-websocket-accept',
      'sec-websocket-protocol',
      'sec-websocket-extensions',
    ])
      if (response.headers[name]) handshake.push(`${name}: ${response.headers[name]}`);
    client.write(handshake.join('\r\n') + '\r\n\r\n');
    target.on('error', () => client.destroy());
    target.on('close', () => client.destroy());
    client.on('close', () => target.destroy());
    if (rest.length) client.write(rest);
    if (head.length) target.write(head);
    target.pipe(client).pipe(target);
  });
  if (res) req.pipe(upstream);
  else upstream.end();
}

export function gateways(team, https) {
  const active = new Map();
  function stop(id) {
    const entry = active.get(id);
    if (!entry) return;
    active.delete(id);
    entry.server.close();
    for (const socket of entry.sockets) socket.destroy();
  }
  async function reconcile(rows) {
    const routes = new Map(
      rows.filter((row) => row.httpsPort && !row.blocked).map((row) => [row.id, row]),
    );
    for (const [id, entry] of active) {
      const next = routes.get(id);
      if (!next || next.host !== entry.row.host || next.server !== entry.row.server) stop(id);
    }
    for (const [id, row] of routes) {
      if (active.has(id) || row.host !== `${https.domain}:${row.httpsPort}`) continue;
      const server = createServer(https.tls);
      const sockets = new Set();
      server.maxConnections = 64;
      server.headersTimeout = 15000;
      server.requestTimeout = 30000;
      // Limit concurrent SSH processes even for pipelined or idle clients.
      if (row.server) server.maxRequestsPerSocket = 1;
      server.on('connection', (socket) => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      server.on('request', (req, res) => {
        req.on('error', () => res.destroy());
        forward(team, row, req, res);
      });
      server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => socket.destroy());
        forward(team, row, req, null, head);
      });
      try {
        server.listen(row.httpsPort, '0.0.0.0');
        await once(server, 'listening');
        active.set(id, { row, server, sockets });
        server.on('error', () => stop(id));
      } catch {
        server.close();
        console.error(`环境 ${id} 的 HTTPS 端口 ${row.httpsPort} 无法监听。`);
      }
    }
  }
  return {
    reconcile,
    ready: (id) => active.has(id),
    close: () => {
      for (const id of active.keys()) stop(id);
    },
  };
}
