import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { roxyAction } from '../electron/roxy.cjs';

const request = {
  action: 'open',
  port: 50000,
  token: 'test-only-local-key',
  workspaceId: '1024',
  dirId: 'profile-1',
};
test('local profile actions require valid employee inputs, native confirmation and a successful health check', async () => {
  const unexpected = () => assert.fail('unexpected operation');
  for (const patch of [
    { token: '' },
    { token: 'invalid\nheader' },
    { port: 80 },
    { port: 65536 },
    { port: '50000' },
    { workspaceId: '23a' },
    { dirId: '../x' },
    { action: 'create' },
  ])
    assert.equal(await roxyAction({ ...request, ...patch }, unexpected, unexpected), 'invalid');
  assert.equal(await roxyAction(request, () => false, unexpected), 'cancelled');
  let probes = 0;
  assert.equal(
    await roxyAction(
      request,
      () => true,
      () => {
        probes++;
        return 'denied';
      },
    ),
    'denied',
  );
  assert.equal(probes, 1);
  const first = roxyAction(
    request,
    () => true,
    async (_, body) => (body ? 'timeout' : 'ok'),
  );
  assert.equal(await roxyAction(request, unexpected, unexpected), 'busy');
  assert.equal(await first, 'uncertain');
});

test('local API only receives the selected profile and returns a sanitized status', async (t) => {
  const calls = [];
  let redirect = false;
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.token, request.token);
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push([req.method, req.url, body ? JSON.parse(body) : null]);
    if (redirect) {
      res.writeHead(302, { Location: '/another' });
      res.end();
      return;
    }
    res.end(JSON.stringify({ code: 0, data: { ws: 'do-not-forward', user: 'hidden' } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  assert.equal(await roxyAction({ ...request, port, extra: 'ignored' }, () => true), 'opened');
  assert.deepEqual(calls, [
    ['GET', '/health', null],
    ['POST', '/browser/open', { workspaceId: '1024', dirId: 'profile-1' }],
  ]);
  redirect = true;
  assert.equal(await roxyAction({ action: 'health', port, token: request.token }), 'unavailable');
  assert.equal(calls.length, 3);
});
