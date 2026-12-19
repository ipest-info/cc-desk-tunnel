import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import http from 'node:http';
import { connect, createServer } from 'node:net';
import { authenticatedRelay } from './relay.mjs';

const auth = { username: 'account', password: ' p@ss:字$ ' };
const header = 'Basic ' + Buffer.from('account: p@ss:字$ ').toString('base64');
async function start(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}
async function ordinary(url) {
  const req = http.request(url, {
    method: 'POST',
    path: 'http://example.invalid/test',
    headers: {
      host: 'example.invalid',
      'proxy-authorization': 'Basic wrong',
      authorization: 'Bearer origin',
    },
  });
  req.end('body');
  const [response] = await once(req, 'response');
  let body = '';
  for await (const part of response) body += part;
  return [response.statusCode, body];
}
async function tunnel(url) {
  const client = connect(new URL(url).port, '127.0.0.1');
  client.setTimeout(3000, () => client.destroy(new Error('timeout')));
  client.write(
    'CONNECT example.invalid:443 HTTP/1.1\r\nHost: example.invalid:443\r\nProxy-Authorization: Basic wrong\r\n\r\nhello',
  );
  let output = '';
  for await (const part of client) output += part;
  return output;
}
test('HTTP and CONNECT authenticate only at the fixed proxy, including bytes after the headers', async (t) => {
  const upstream = http.createServer(async (req, res) => {
    assert.equal(req.headers['proxy-authorization'], header);
    assert.equal(req.headers.authorization, 'Bearer origin');
    assert.equal(req.headers.host, 'example.invalid');
    assert.equal(req.url, 'http://example.invalid/test');
    let body = '';
    for await (const part of req) body += part;
    res.end(body);
  });
  upstream.on('connect', (req, socket, head) => {
    assert.equal(req.headers['proxy-authorization'], header);
    assert.equal(req.url, 'example.invalid:443');
    socket.write('HTTP/1.1 200 OK\r\n\r\nwelcome:');
    if (head.length) socket.end(head);
    else socket.once('data', (chunk) => socket.end(chunk));
  });
  const relay = await start(t, authenticatedRelay(await start(t, upstream), auth));
  assert.deepEqual(await ordinary(relay), [200, 'body']);
  assert.equal(await tunnel(relay), 'HTTP/1.1 200 Connection Established\r\n\r\nwelcome:hello');
});
test('wrong password returns 407 without exposing the proxy response, offline upstream fails closed', async (t) => {
  const upstream = http.createServer((req, res) => {
    assert.notEqual(req.headers['proxy-authorization'], header);
    res.writeHead(407).end('private');
  });
  upstream.on('connect', (req, socket) => socket.end('HTTP/1.1 407 Auth Required\r\n\r\nprivate'));
  const endpoint = await start(t, upstream);
  assert.throws(() => authenticatedRelay(endpoint, { username: 'x', password: '' }));
  const relay = await start(t, authenticatedRelay(endpoint, { ...auth, password: 'wrong' }));
  assert.deepEqual(await ordinary(relay), [407, '']);
  const rejected = await tunnel(relay);
  assert.match(rejected, /^HTTP\/1.1 407 /);
  assert.doesNotMatch(rejected, /private/);
  upstream.close();
  assert.deepEqual(await ordinary(relay), [502, '']);
  assert.match(await tunnel(relay), /^HTTP\/1.1 502 /);
});

test('TRACE never reaches the proxy and invalid upstream status codes fail closed', async (t) => {
  const seen = [];
  const upstream = createServer((socket) =>
    socket.once('data', (chunk) => {
      const text = chunk.toString();
      const [method, target] = text.split(' ');
      seen.push([method, /^max-forwards:/im.test(text)]);
      socket.end(
        target.endsWith('/099')
          ? 'HTTP/1.1 099 Odd\r\nContent-Length: 0\r\n\r\n'
          : 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok',
      );
    }),
  );
  const relay = await start(t, authenticatedRelay(await start(t, upstream), auth));
  const send = async (method, path = '/', headers = {}) => {
    const req = http.request(relay, {
      method,
      path: 'http://example.invalid' + path,
      headers,
      agent: false,
    });
    req.end();
    const [response] = await once(req, 'response');
    response.resume();
    return response.statusCode;
  };
  assert.equal(await send('TRACE', '/', { 'max-forwards': '0' }), 405);
  assert.equal(await send('OPTIONS', '/', { 'max-forwards': '0' }), 200);
  assert.equal(await send('GET', '/099'), 502);
  assert.equal(await send('GET'), 200);
  assert.deepEqual(seen, [
    ['OPTIONS', false],
    ['GET', false],
    ['GET', false],
  ]);
});
