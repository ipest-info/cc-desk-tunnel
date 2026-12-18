import { saveProxy } from './proxy-auth.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { once } from 'node:events';
import { serverRegistry } from './servers.mjs';
import { createTeam } from './team.mjs';
import { plan, operate, connectionToken } from './runtime.mjs';
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cctun-nodes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const example = new URL('workspaces.example.json', import.meta.url);
const posix = { skip: process.platform === 'win32' };
test(
  'OpenSSH uses the deployment public key, pins the host, and never falls back to the local runner',
  posix,
  async (t) => {
    const { default: ssh } = await import('ssh2');
    const root = temp(t);
    const file = join(root, 'team.json');
    copyFileSync(example, file);
    const keys = ssh.utils.generateKeyPairSync('ed25519');
    const registry = serverRegistry(root);
    const { publicKey } = await registry.manage({ kind: 'publicKey' }, []);
    assert.equal(statSync(join(root, '.ssh-nodes/deploy')).mode & 0o777, 0o600);
    const calls = [];
    const listener = new ssh.Server({ hostKeys: [keys.private] }, (client) => {
      client
        .on('error', () => {})
        .on('authentication', (ctx) => {
          if (
            ctx.method !== 'publickey' ||
            ctx.username !== 'deploy' ||
            ctx.key.data.toString('base64') !== publicKey.split(' ')[1]
          )
            return ctx.reject();
          if (ctx.signature && !ssh.utils.parseKey(publicKey).verify(ctx.blob, ctx.signature))
            return ctx.reject();
          ctx.accept();
        })
        .on('ready', () =>
          client.on('session', (accept) =>
            accept().on('exec', (open, deny, info) => {
              const stream = open();
              if (info.command.includes('channel.mjs')) {
                assert.match(info.command, /channel\.mjs remote 28002/);
                stream.once('data', () => {
                  stream.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok');
                  stream.exit(0);
                  stream.end();
                });
                return;
              }
              let input = '';
              stream.on('data', (part) => (input += part));
              stream.on('end', () => {
                calls.push(info.command);
                if (input) {
                  const { row, action, auth } = JSON.parse(input);
                  assert.equal(row.server, 'east');
                  assert.ok(['status', 'apply', 'remove'].includes(action));
                  assert.deepEqual(
                    auth,
                    action === 'apply'
                      ? { username: 'demo-user', password: 'test-only' }
                      : undefined,
                  );
                  assert.ok(!JSON.stringify(row).includes('test-only'));
                  stream.write(
                    JSON.stringify({ status: action === 'remove' ? 'removed' : 'healthy' }),
                  );
                }
                stream.exit(0);
                stream.end();
              });
            }),
          ),
        );
    });
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    t.after(() => listener.close());
    const server = {
      id: 'east',
      user: 'deploy',
      host: '127.0.0.1',
      port: listener.address().port,
      hostKey: keys.public.split(' ').slice(0, 2).join(' '),
    };
    await assert.rejects(
      registry.manage({ kind: 'register', server: { ...server, host: '-oInvalid' } }, []),
    );
    await registry.manage({ kind: 'register', server }, []);
    await registry.manage({ kind: 'test', id: 'east' }, []);
    assert.match(calls[0], /sudo -n sh/);
    const team = createTeam({ file, root, run: () => assert.fail('local fallback') });
    const saved = await team.update(team.list().version, {
      kind: 'add',
      employee: { id: 'remote', port: 18100, mode: 'terminal', server: 'east' },
      network: {
        proxy: 'http://proxy.invalid:8080',
        auth: { username: 'demo-user', password: 'test-only' },
      },
    });
    assert.equal((await team.execute('remote', 'status', saved.version))[0].status, 'healthy');
    assert.equal((await team.execute('remote', 'apply', saved.version))[0].status, 'healthy');
    assert.doesNotMatch(calls[2], /test-only|demo-user/);
    assert.match(calls[1], /worker.mjs/);
    assert.doesNotMatch(calls[1], /proxy.invalid/);
    await assert.rejects(
      team.servers.manage({ kind: 'remove', id: 'east' }, saved.rows),
      /assigned/,
    );
    const other = serverRegistry(temp(t));
    await other.manage(
      {
        kind: 'register',
        server: { ...server, hostKey: publicKey.split(' ').slice(0, 2).join(' ') },
      },
      [],
    );
    await assert.rejects(other.manage({ kind: 'test', id: 'east' }, []));
    assert.equal(calls.length, 3);
    const http = request({
      createConnection: () => registry.channel({ id: 'remote', server: 'east', httpsPort: 28002 }),
    });
    http.end();
    const [response] = await once(http, 'response');
    let body = '';
    for await (const part of response) body += part;
    assert.equal(body, 'ok');
    await team.remove(saved.version, { id: 'remote', confirm: 'remote' }, async () => {});
    assert.ok(!team.list().rows.some((row) => row.id === 'remote'));
    assert.match(calls.at(-1), /worker.mjs/);
  },
);
test('revocation stops the environment and rotates only its service token', posix, async (t) => {
  const root = temp(t),
    rows = plan(JSON.parse(readFileSync(example, 'utf8'))).slice(0, 1);
  const run = async () => ({ stdout: '' });
  for (const row of rows) saveProxy(root, row, { username: 'demo-user', password: 'test-only' });
  await operate(root, rows, 'apply', run, process.getuid());
  const previous = connectionToken(root, 'alice');
  const [result] = await operate(root, rows, 'revoke', run, process.getuid());
  assert.equal(result.status, 'disabled');
  assert.notEqual(connectionToken(root, 'alice'), previous);
  assert.equal((await operate(root, rows, 'apply', run, process.getuid()))[0].status, 'disabled');
});
