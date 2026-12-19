import { createServer, connect, isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { existsSync, rmSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { proxyCredentials, relayCredentials } from './proxy-auth.mjs';

function bridge(client, target) {
  client.on('error', () => target.destroy());
  target.on('error', () => client.destroy());
  client.on('close', () => target.destroy());
  target.on('close', () => client.destroy());
  client.pipe(target).pipe(client);
}

function endToEnd(headers) {
  const result = { ...headers };
  for (const key of [
    'connection',
    'keep-alive',
    'proxy-connection',
    'proxy-authorization',
    'proxy-authenticate',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    ...(headers.connection || '').toLowerCase().split(','),
  ])
    delete result[key.trim()];
  return result;
}

// Dial only the configured proxy, including for CONNECT. Never copy client proxy credentials
// or send our own credentials inside the tunnel to the destination.
export function authenticatedRelay(endpoint, auth) {
  const upstream = new URL(endpoint);
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password)
    throw new Error('Invalid upstream');
  const { username, password } = proxyCredentials.parse(auth);
  const authorization = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
  const tls = upstream.protocol === 'https:';
  const request = (method, path, headers) =>
    (tls ? https : http).request({
      hostname: upstream.hostname,
      port: upstream.port || (tls ? 443 : 80),
      servername: isIP(upstream.hostname) ? '' : upstream.hostname,
      agent: false,
      method,
      path,
      headers: { ...headers, 'proxy-authorization': authorization },
    });
  const server = http.createServer((req, res) => {
    if (!/^http:\/\/[^/\s]+/i.test(req.url)) return res.writeHead(400).end();
    // TRACE with Max-Forwards: 0 makes the proxy answer itself and echo the request, including the
    // Proxy-Authorization header this relay adds: the employee would read the proxy password.
    if (req.method === 'TRACE') return res.writeHead(405).end();
    const headers = endToEnd(req.headers);
    delete headers['max-forwards'];
    const outgoing = request(req.method, req.url, headers);
    outgoing.on('error', () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
    res.on('close', () => outgoing.destroy());
    outgoing.on('response', (upstreamResponse) => {
      const status = upstreamResponse.statusCode;
      if (status === 407) {
        upstreamResponse.destroy();
        return res.writeHead(407).end();
      }
      // writeHead throws on codes below 100, which would stop the relay; a 101 without an upgrade
      // request would hang the client. Neither is a valid answer to a proxied request.
      if (!(status >= 200 && status <= 599)) {
        upstreamResponse.destroy();
        return res.writeHead(502).end();
      }
      res.writeHead(upstreamResponse.statusCode, endToEnd(upstreamResponse.headers));
      upstreamResponse.on('error', () => res.destroy());
      upstreamResponse.pipe(res);
    });
    req.pipe(outgoing);
  });
  server.on('connect', (req, client, head) => {
    client.on('error', () => client.destroy());
    if (!/^(?:[a-z0-9._-]+|\[[a-f0-9:]+\]):\d{1,5}$/i.test(req.url))
      return client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    const outgoing = request('CONNECT', req.url, { host: req.url });
    outgoing.setTimeout(30000, () => outgoing.destroy());
    client.on('close', () => outgoing.destroy());
    const reject = (status) => {
      const code = status === 407 ? 407 : 502;
      if (!client.destroyed && !client.writableEnded)
        client.end(
          `HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
        );
    };
    outgoing.on('error', () => reject(502));
    outgoing.on('connect', (response, target, rest) => {
      if (client.destroyed || response.statusCode < 200 || response.statusCode >= 300) {
        target.destroy();
        return reject(response.statusCode);
      }
      target.setTimeout(0);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (rest.length) client.write(rest);
      if (head.length) target.write(head);
      bridge(client, target);
    });
    outgoing.end();
  });
  return server;
}

if (import.meta.main) {
  const { UPSTREAM, PROXY_REVISION } = process.env;
  const auth = relayCredentials('/run/secrets/proxy.json', UPSTREAM, PROXY_REVISION);
  // Resolve the private alias so the proxy is never exposed on the public bridge.
  const { address } = await lookup('egress-only', { family: 4 });
  authenticatedRelay(UPSTREAM, auth).listen(3128, address);
  const inbound = createServer((client) => bridge(client, connect(8787, 'proxy')));
  if (existsSync('/run/cctun')) {
    rmSync('/run/cctun/web.sock', { force: true });
    inbound.listen('/run/cctun/web.sock');
  } else inbound.listen(8787, '0.0.0.0');
}
