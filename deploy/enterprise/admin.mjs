import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createMonitor } from './monitor.mjs';
import { createAccess } from './access.mjs';
import { gateways } from './gateway.mjs';
import { TeamError } from './team.mjs';
import { workspaceIdSchema } from '../../packages/protocol/src/workspace.ts';

// What a rejected change targeted, for the audit log: only well-formed ids, never free text.
const target = (value) => (workspaceIdSchema.safeParse(value).success ? value : '—');
const accountKinds = ['invite', 'grant', 'disable', 'restore', 'reissue'];

// Only validated configuration edits and fixed operations are accepted. No paths or Docker arguments.
export async function startAdmin(rows, operate, team, { port = 0, https, database } = {}) {
  const access = team && (await createAccess(team, Date.now, database));
  const gateway = https && team ? gateways(team, https) : undefined;
  const monitor = team && createMonitor(team, access);
  const fragment = access ? access.fragment : randomBytes(32).toString('hex');
  async function list(actor) {
    if (!access) return { rows, preview: !operate };
    const data = team.list();
    if (actor.role === 'employee') {
      const rows = data.rows
        .filter((row) => actor.workspaces.includes(row.id))
        .map(({ id, host, mode, browserProxy, proxied, cpus, memoryMiB, maxRuns, blocked }) => ({
          id,
          host,
          mode,
          browserProxy,
          proxied,
          cpus,
          memoryMiB,
          maxRuns,
          blocked,
        }));
      return { actor, demo: data.demo, rows };
    }
    return {
      ...data,
      actor,
      events: await access.events(),
      servers: actor.role === 'admin' ? team.servers.list() : undefined,
      accounts: actor.role === 'admin' ? await access.accounts() : undefined,
    };
  }
  const assetFiles = [
    ['/', 'admin.html', 'text/html'],
    ['/console.css', 'console.css', 'text/css'],
    ['/help.js', 'help.js', 'text/javascript'],
    ['/portal.js', 'portal.js', 'text/javascript'],
    ['/admin.js', 'admin.js', 'text/javascript'],
    ['/usage.js', 'usage.js', 'text/javascript'],
    ['/admin.css', 'admin.css', 'text/css'],
    [
      '/client-guides/roxy/README.md',
      'client-guides/roxy/README.md',
      'text/markdown',
      'ccdt-roxy-guide.md',
    ],
    [
      '/client-guides/roxy/README.en.md',
      'client-guides/roxy/README.en.md',
      'text/markdown',
      'ccdt-roxy-guide.en.md',
    ],
    [
      '/client-guides/roxy/THIRD-PARTY-NOTICE.md',
      'client-guides/roxy/THIRD-PARTY-NOTICE.md',
      'text/markdown',
      'roxy-third-party-notice.md',
    ],
    [
      '/client-guides/roxy/macos/roxy-claude-auth.sh',
      'client-guides/roxy/macos/roxy-claude-auth.sh',
      'text/plain',
      'roxy-claude-auth.sh',
    ],
    [
      '/client-guides/roxy/windows/roxy-claude-auth.ps1',
      'client-guides/roxy/windows/roxy-claude-auth.ps1',
      'text/plain',
      'roxy-claude-auth.ps1',
    ],
    [
      '/client-guides/roxy/shared/roxy-api-runner.mjs',
      'client-guides/roxy/shared/roxy-api-runner.mjs',
      'text/javascript',
      'roxy-api-runner.mjs',
    ],
    [
      '/client-guides/roxy/shared/roxy-cjk-shield/manifest.json',
      'client-guides/roxy/shared/roxy-cjk-shield/manifest.json',
      'application/json',
      'roxy-cjk-shield-manifest.json',
    ],
    [
      '/client-guides/roxy/shared/roxy-cjk-shield/shield.js',
      'client-guides/roxy/shared/roxy-cjk-shield/shield.js',
      'text/javascript',
      'roxy-cjk-shield.js',
    ],
  ];
  const assets = new Map(
    assetFiles.map(([path, name, type, download]) => [
      path,
      { type, download, body: readFileSync(new URL(name, import.meta.url)) },
    ]),
  );
  let busy = false;
  let closing = false;
  const server = https ? createHttpsServer(https.tls) : createServer();
  server.headersTimeout = 20_000;
  server.requestTimeout = 60_000;
  server.keepAliveTimeout = 5_000;
  server.maxConnections = 512;
  // On SIGTERM (systemctl restart, certificate renewal, upgrade) refuse new changes and wait for the
  // running one. Exiting mid-operation leaves half-applied containers and stale locks behind.
  server.drain = async () => {
    closing = true;
    while (busy) await once(server, 'idle');
  };
  server.on('request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'",
    );
    const reply = (code, data = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const host = `${https?.domain ?? '127.0.0.1'}:${server.address().port}`;
    const origin = `${https ? 'https' : 'http'}://${host}`;
    if (req.headers.host !== host) return reply(403);
    const asset = assets.get(req.url === '/?expired' ? '/' : req.url);
    if (req.method === 'GET' && asset) {
      const headers = { 'Content-Type': `${asset.type}; charset=utf-8` };
      if (asset.download)
        headers['Content-Disposition'] = `attachment; filename=\"${asset.download}\"`;
      res.writeHead(200, headers);
      return res.end(asset.body);
    }
    if (req.method === 'GET' && req.url === '/entry') return reply(200, { console: !!access });
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization)?.[1] || '';
    const post = req.method === 'POST';
    if (post && (!operate || req.headers.origin !== origin)) return reply(403);
    if (post && closing) return reply(503, { error: 'closing' });
    let locked = false;
    try {
      const auth = access && post && /^\/(setup|activate|login)$/.exec(req.url);
      let body;
      if (
        auth ||
        (post &&
          access &&
          ['/edit', '/remove', '/proxy-count', '/accounts', '/budget', '/servers'].includes(
            req.url,
          ))
      ) {
        if (req.headers['content-type'] !== 'application/json') return reply(415);
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (req.url === '/accounts' ? 24576 : 8192)) return reply(413);
          chunks.push(chunk);
        }
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (size > 8192 && !['grant', 'invite'].includes(body?.kind)) return reply(413);
        } catch {
          return reply(400, { error: 'invalid' });
        }
      }
      if (auth) {
        const session = await access.authenticate(auth[1], body, token, req.socket.remoteAddress);
        if (auth[1] === 'setup') server.emit('initialized');
        return reply(200, { token: session });
      }
      const actor = access ? await access.identify(token) : token === fragment && { role: 'admin' };
      if (!actor) return reply(access && token ? 401 : 403);
      if (req.method === 'GET' && req.url === '/list') return reply(200, await list(actor));
      if (req.method === 'GET' && req.url === '/session') return reply(200);
      if (monitor && req.method === 'GET' && req.url === '/monitor') {
        const report = await monitor(actor);
        if (!(await access.identify(token))) return reply(401);
        return reply(200, report);
      }
      if (!post) return reply(403);
      if (access && req.url === '/logout') {
        await access.logout(actor, token);
        return reply(200);
      }
      const match = /^\/(apply|status|stop|enable|check|sync)\/([a-z0-9-]+)$/.exec(req.url);
      const employee = actor.role === 'employee';
      const secret = access && /^\/credentials\/([a-z0-9-]+)$/.exec(req.url);
      if (
        secret &&
        (actor.role === 'admin' || (employee && actor.workspaces.includes(secret[1])))
      ) {
        if (busy) return reply(409, { error: 'busy' });
        locked = busy = true;
        const finish = await access.begin(actor, 'credentials', secret[1]);
        try {
          const connection = await team.credentials(secret[1], team.list().version);
          if (!(await access.identify(token))) {
            await finish('denied');
            return reply(401);
          }
          await finish('ok');
          return reply(200, connection);
        } catch (error) {
          await finish('failed');
          throw error;
        }
      }
      if (
        actor.role !== 'admin' &&
        (match?.[1] !== 'status' || (employee && !actor.workspaces.includes(match[2])))
      ) {
        await access.record(actor, 'permission', '—', 'denied');
        return reply(403);
      }
      if (access && req.url === '/proxy-count')
        return reply(200, team.proxyCount(req.headers['if-match'], body));
      if (access && req.url === '/budget') {
        let budget;
        try {
          budget = await access.setBudget(actor, body, req.headers['if-match']);
        } catch (error) {
          await access.record(actor, 'budget', target(body?.id), 'failed').catch(() => {});
          throw error;
        }
        return reply(200, { budget, events: await access.events() });
      }
      // Status only reads: it must neither wait for nor block an operation in progress.
      if (match?.[1] !== 'status') {
        if (busy) return reply(409, { error: 'busy' });
        locked = busy = true;
      }
      if (access && req.url === '/servers') {
        const id = body?.id ?? body?.server?.id;
        const kind = ['register', 'test', 'prepare', 'remove', 'publicKey'].includes(body?.kind)
          ? body.kind
          : 'unknown';
        const finish = await access.begin(
          actor,
          'server',
          typeof id === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(id) ? `${kind} · ${id}` : kind,
        );
        try {
          const result = await team.servers.manage(body, team.list().rows);
          await finish('ok');
          return reply(200, {
            ...result,
            servers: team.servers.list(),
            events: await access.events(),
          });
        } catch (error) {
          await finish('failed');
          throw new TeamError(
            ['duplicate', 'assigned'].includes(error.message) ? error.message : 'server',
          );
        }
      }
      if (access && req.url === '/accounts') {
        let code;
        try {
          ({ code } = await access.manage(actor, body));
        } catch (error) {
          const kind = accountKinds.includes(body?.kind) ? body.kind : 'account';
          await access.record(actor, kind, target(body?.name), 'failed').catch(() => {});
          throw error;
        }
        return reply(200, {
          code,
          accounts: await access.accounts(),
          events: await access.events(),
        });
      }

      const version = employee ? team.list().version : req.headers['if-match'];
      if (access && ['/edit', '/remove'].includes(req.url)) {
        let finish;
        try {
          if (req.url === '/remove') {
            if (!team.list().rows.some((row) => row.id === body?.id))
              throw new TeamError('missing');
            finish = await access.begin(actor, 'remove', body.id);
            await team.remove(version, body, access.clearWorkspace);
          } else {
            if (port && [port, 15432].includes(body?.employee?.port))
              throw new TeamError('port reserved');
            await team.update(version, body, async (kind, id) => {
              finish = await access.begin(actor, kind, id);
              if (kind === 'add') await access.clearWorkspace(id);
            });
          }
        } catch (error) {
          if (finish) await finish('failed');
          else await access.record(actor, 'change', '—', 'failed');
          throw error;
        }
        await gateway?.reconcile(team.list().rows);
        await finish('saved');
        return reply(200, await list(actor));
      }
      if (!match || !(team ? team.list().rows : rows).some((row) => row.id === match[2]))
        return reply(404);
      const [, op, id] = match;
      const finish = op !== 'status' ? await access?.begin(actor, op, id) : undefined;
      let result;
      try {
        [result] = team ? await operate(id, op, version) : await operate(id, op);
      } catch (error) {
        await finish?.('failed');
        throw error;
      }
      if (gateway && ['status', 'apply', 'enable'].includes(op) && result.status === 'healthy') {
        const row = team.list().rows.find((row) => row.id === id);
        if (row?.httpsPort && !gateway.ready(id))
          result = { ...result, status: 'gateway-error', stage: 'gateway' };
      }
      await finish?.(result.status);
      if (access && !(await access.identify(token))) return reply(401);
      return reply(200, {
        status: result.status,
        changed: !!result.changed,
        http: employee ? undefined : result.http,
        stage: employee ? undefined : result.stage,
        events: op !== 'status' ? await access?.events() : undefined,
      });
    } catch (error) {
      if (error instanceof TeamError) {
        const code = { stale: 409, credentials: 401, limited: 429 }[error.message] || 400;
        return reply(code, { error: error.message });
      }
      reply(500, { error: 'file' });
    } finally {
      if (locked) {
        busy = false;
        server.emit('idle');
      }
    }
  });
  server.once('close', () => {
    gateway?.close();
    access?.close();
  });
  server.listen(port, https ? '0.0.0.0' : '127.0.0.1');
  try {
    await once(server, 'listening');
    await gateway?.reconcile(rows);
  } catch (error) {
    await access?.close();
    throw error;
  }
  const origin = `${https ? 'https' : 'http'}://${https?.domain ?? '127.0.0.1'}:${server.address().port}`;
  return {
    server,
    url: `${origin}/${fragment ? '#' + fragment : ''}`,
  };
}
