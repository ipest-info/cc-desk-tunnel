import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import {
  localApi,
  parseProxy,
  prepareProfile,
  probeProxy,
} from './client-guides/roxy/shared/roxy-api-runner.mjs';

const url = 'https://operator:p%40ss%3A%23@proxy.example:8443';
const proxy = parseProxy(url);
test('proxy input requires authentication, preserves HTTPS and never falls back to direct', () => {
  assert.equal(proxy.proxyCategory, 'HTTPS');
  assert.equal(proxy.proxyPassword, 'p@ss:#');
  assert.deepEqual(parseProxy('proxy.example:8443:operator:p@ss:#', 'HTTPS'), proxy);
  for (const input of [
    'direct',
    'https://proxy.example:1',
    'https://a:%0A@host:80',
    'http://a:b@host:65536',
    'http://u%3Aname:p@host:80',
    'host:8:user:',
    'host:8::pwd',
    'a/b:1:u:pwd',
  ])
    assert.throws(() => parseProxy(input, 'HTTP'));
  assert.throws(() => parseProxy('example.org:443:name:pass'));
  const targets = [];
  const exit = probeProxy(proxy, (_, args, options) => {
    assert.deepEqual(args.slice(0, 3), ['-q', '--noproxy', '']);
    assert.ok(!args.join(' ').includes('operator'));
    assert.ok(options.input.includes(url));
    targets.push(args.at(-1));
    return '192.0.2.1';
  });
  assert.equal(exit, '192.0.2.1');
  assert.equal(new Set(targets).size, 2);
  let last = 0;
  assert.throws(() => probeProxy(proxy, () => `192.0.2.${++last}`), /不一致/);
  assert.throws(
    () =>
      probeProxy(proxy, () => {
        throw Error(url);
      }),
    /出口检测失败/,
  );
});

function scenario(inputs, overrides = {}) {
  const calls = [],
    logs = [];
  const results = {
    '/browser/workspace': { rows: [{ id: 11 }, { id: 22 }] },
    '/browser/list_v3': { rows: [], total: 0 },
    '/browser/create': { dirId: 'own' },
    '/browser/detail': { rows: [{ workspaceId: 22, dirId: 'own', proxyInfo: proxy }] },
    ...overrides,
  };
  const run = () =>
    prepareProfile({
      api: async (path, data) => {
        calls.push([path, data]);
        return typeof results[path] === 'function' ? results[path](data) : results[path];
      },
      ask: async (_, hidden) => {
        const reply = inputs.shift();
        assert.notEqual(reply, undefined);
        if (reply === url) assert.equal(hidden, true);
        return reply;
      },
      log: (msg) => logs.push(msg),
      probe: () => '192.0.2.1',
    });
  return { run, calls, logs };
}

test('explicit team, named new profile, verified proxy and opt-in opening; no secret logging', async () => {
  const { run, calls, logs } = scenario(['2', '2', 'alice', url, 'y', 'y', 'y']);
  await run();
  const created = calls.find(([path]) => path === '/browser/create')[1];
  assert.equal(created.workspaceId, 22);
  assert.equal(created.windowName, 'CCTUN-alice');
  assert.deepEqual(created.proxyInfo, proxy);
  assert.deepEqual(created.defaultOpenUrl, ['https://claude.ai/login']);
  assert.deepEqual(calls.at(-1), ['/browser/open', { workspaceId: 22, dirId: 'own' }]);
  assert.doesNotMatch(logs.join(' '), /operator|p@ss|p%40ss/);
});

test('existing windows are never modified; duplicate, ambiguous and cancelled flows stop safely', async () => {
  const existing = scenario(['2', '1', 'own', 'y']);
  await existing.run();
  assert.deepEqual(
    existing.calls.map(([p]) => p),
    ['/health', '/browser/workspace', '/browser/detail', '/browser/open'],
  );
  const duplicate = scenario(['2', '2', 'alice'], {
    '/browser/list_v3': { rows: [{ dirId: 'other', windowName: 'CCTUN-alice' }] },
  });
  await assert.rejects(duplicate.run, /匹配窗口/);
  assert.equal(duplicate.calls.at(-1)[0], '/browser/list_v3');
  for (const detail of [
    null,
    { dirId: 'other', proxyInfo: proxy },
    { dirId: 'own', workspaceId: 11, proxyInfo: proxy },
    { dirId: 'own', proxyInfo: { ...proxy, proxyMethod: 'direct' } },
    { dirId: 'own', proxyInfo: { ...proxy, proxyPassword: '' } },
  ]) {
    const bad = scenario(['2', '1', 'own'], { '/browser/detail': detail });
    await assert.rejects(bad.run, /未自动打开/);
    assert.equal(bad.calls.at(-1)[0], '/browser/detail');
  }
  const cancelled = scenario(['2', '2', 'alice', url, 'y', '']);
  await cancelled.run();
  assert.equal(cancelled.calls.at(-1)[0], '/browser/list_v3');
  const changed = scenario(['2', '2', 'alice', url, 'y', 'y'], {
    '/browser/detail': { dirId: 'own', proxyInfo: { ...proxy, proxyCategory: 'HTTP' } },
  });
  await assert.rejects(changed.run, /未自动打开/);
  assert.equal(changed.calls.at(-1)[0], '/browser/detail');
});

test('unfiltered lists are paged and a changed saved password stops opening', async () => {
  const duplicate = scenario(['2', '2', 'alice'], {
    '/browser/list_v3': ({ page_index }) => ({
      total: 2,
      rows: [
        page_index === 1
          ? { dirId: 'bob', windowName: 'CCTUN-bob' }
          : { dirId: 'old', windowName: 'CCTUN-alice' },
      ],
    }),
  });
  await assert.rejects(duplicate.run, /匹配窗口/);
  assert.equal(duplicate.calls.at(-1)[1].page_index, 2);
  const changed = scenario(['2', '2', 'alice', url, 'y', 'y'], {
    '/browser/list_v3': { total: 1, rows: [{ dirId: 'bob', windowName: 'CCTUN-bob' }] },
    '/browser/create': { id: 'own' },
    '/browser/detail': { dirId: 'own', proxyInfo: { ...proxy, proxyPassword: 'different' } },
  });
  await assert.rejects(changed.run, /未自动打开/);
  assert.equal(changed.calls.at(-1)[0], '/browser/detail');
});

test('Local API uses loopback, sends tokens only in headers and refuses redirects', async (t) => {
  assert.throws(() => localApi('50000/path', 'key'));
  assert.throws(() => localApi(50000, 'a\nb'));
  const seen = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    seen.push([req.method, req.url, req.headers.token, Buffer.concat(chunks).toString()]);
    if (req.url === '/health') res.writeHead(302, { Location: '/unexpected' });
    res.end(JSON.stringify({ code: 0, data: { ok: true } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const api = localApi(server.address().port, 'local-test');
  await assert.rejects(api('/health'), /请求失败/);
  const target = { workspaceId: 11, dirId: 'own' };
  await api('/browser/detail', target);
  await api('/browser/open', target);
  assert.deepEqual(seen, [
    ['GET', '/health', 'local-test', ''],
    ['GET', '/browser/detail?workspaceId=11&dirId=own', 'local-test', ''],
    ['POST', '/browser/open', 'local-test', JSON.stringify(target)],
  ]);
});
