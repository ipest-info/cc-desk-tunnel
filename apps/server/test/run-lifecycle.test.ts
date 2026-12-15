import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, serverMessageSchema } from '@cc-desk-tunnel/protocol';
import type { EventPayload, ServerMessage } from '@cc-desk-tunnel/protocol';
import { runClaude } from '../src/claude.ts';
import { createProxyServer } from '../src/server.ts';
import { take } from './fixtures/wait.ts';
import type { ClaudeRun } from '../src/claude.ts';
import { NativeInput } from '../src/native-input.ts';

// What the service's adapter makes of the moments around a turn, with a stand-in for Claude Code that plays them on
// cue (fixtures/stand-in-cli.mjs): a stop once the result is in, a message just as the run would end, a permission
// request the CLI withdraws.
const cli = fileURLToPath(new URL('./fixtures/stand-in-cli.mjs', import.meta.url));
const skip = process.platform === 'win32' && 'the native adapter runs on Linux';

function start(
  plan: string,
  run: (controller: AbortController, input: NativeInput) => Partial<ClaudeRun> = () => ({}),
  environment: Record<string, string> = {},
) {
  const home = mkdtempSync(join(tmpdir(), 'run-lifecycle-'));
  const sessionId = randomUUID();
  const events: EventPayload[] = [];
  const input = new NativeInput(sessionId, (event) => events.push(event));
  const controller = new AbortController();
  input.submit(randomUUID(), 'hello');
  const status = runClaude(
    { executable: cli, environment: { STAND_IN_PLAN: plan, HOME: home, ...environment } },
    {
      sessionId,
      nativeRoot: sessionId,
      projectPath: home,
      permissionMode: 'default',
      input,
      dataDir: join(home, 'data'),
      resume: false,
      signal: controller.signal,
      emit: (event) => events.push(event),
      approve: async () => ({ allowed: false }),
      waiting: () => {},
      turnEnded: () => {},
      controls: {},
      ...run(controller, input),
    },
  ).finally(() => rmSync(home, { recursive: true, force: true }));
  return { status, events, input };
}
const delivery = (events: EventPayload[], messageId: string) =>
  events.flatMap((event) =>
    event.type === 'message.delivery' && event.messageId === messageId ? [event.status] : [],
  );

test('a run stopped once its result is in still ends completed', { skip }, async () => {
  const { status } = start('reply', (controller) => ({ turnEnded: () => controller.abort() }));
  assert.equal(await status, 'completed');
});

test('a run stopped before its result ends cancelled', { skip }, async () => {
  const { status } = start('background', (controller) => ({
    // The turn ended, its background task goes on: the run's outcome is not known yet.
    waiting: (background) => {
      if (background) controller.abort();
    },
  }));
  assert.equal(await status, 'cancelled');
});

test(
  'a message sent as the last background task ends is answered, however slow the CLI is to take it up',
  { skip, timeout: 20_000 },
  async () => {
    let second = '';
    const started = start(
      'background',
      (_controller, input) => ({
        emit: (event) => {
          started.events.push(event);
          // The task is gone and no turn follows: the run would end in three seconds.
          if (event.type === 'native.tasks' && !event.tasks.length && !second) {
            second = randomUUID();
            setTimeout(() => input.submit(second, 'one more thing'), 500);
          }
        },
      }),
      { STAND_IN_DELAY: '3500' },
    );
    assert.equal(await started.status, 'completed');
    assert.ok(second);
    assert.deepEqual(delivery(started.events, second), ['submitted', 'queued', 'received']);
    assert.ok(
      started.events.some((event) => event.type === 'text.delta' && event.text.includes('reply 2')),
    );
  },
);

test('a permission request the CLI withdraws is withdrawn from the user', { skip }, async () => {
  let withdrawn: AbortSignal | undefined;
  const { status } = start('withdrawn', () => ({
    approve: (_toolId, _waiting, _why, _timed, signal) => {
      withdrawn = signal;
      return new Promise((resolve) => {
        if (signal?.aborted) resolve({ allowed: false });
        signal?.addEventListener('abort', () => resolve({ allowed: false }), { once: true });
      });
    },
  }));
  assert.equal(await status, 'completed');
  assert.equal(withdrawn?.aborted, true);
});

// The service with the stand-in as its Claude Code, and a desktop signed in to it.
async function service(t: TestContext, plan: string) {
  const dir = mkdtempSync(join(tmpdir(), 'run-lifecycle-service-'));
  // The service gives the CLI an environment of its own, over the one it inherits.
  process.env.STAND_IN_PLAN = plan;
  t.after(() => delete process.env.STAND_IN_PLAN);
  const token = `test-${randomUUID()}`;
  const server = createProxyServer({
    token,
    dataDir: join(dir, 'data'),
    reverseProxy: true,
    tunnel: { probe: async () => {} },
    claude: { executable: cli },
    graceMs: 0,
    maxRuns: 4,
  });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const socket = new WebSocket((await server.listen(0)).replace('http', 'ws') + '/ws');
  t.after(() => socket.terminate());
  const messages: ServerMessage[] = [];
  socket.on('message', (raw) =>
    messages.push(serverMessageSchema.parse(JSON.parse(raw.toString()))),
  );
  await once(socket, 'open');
  const send = (value: object) => socket.send(JSON.stringify(value));
  const next = (what: string, matches: (message: ServerMessage) => boolean) =>
    take(messages, matches, what);
  send({ type: 'auth', token, protocolVersion: PROTOCOL_VERSION, deviceName: 'Work' });
  send({ type: 'device', id: randomUUID(), platform: 'linux' });
  await next('ready', (message) => message.type === 'ready');
  const request = async (command: object) => {
    const requestId = randomUUID();
    send({ ...command, requestId });
    const reply = await next(
      'response',
      (message) => message.type === 'response' && message.requestId === requestId,
    );
    assert.ok(reply.type === 'response' && reply.ok, JSON.stringify(reply));
    return reply;
  };
  const payload = (sessionId: string, kind: string) => (message: ServerMessage) =>
    message.type === 'session.event' &&
    message.event.sessionId === sessionId &&
    message.event.payload.type === kind;
  const completed = (sessionId: string) => (message: ServerMessage) =>
    payload(sessionId, 'run.status')(message) &&
    message.type === 'session.event' &&
    message.event.payload.type === 'run.status' &&
    message.event.payload.status === 'completed';
  return { server, send, next, request, payload, completed };
}

test(
  'the client is told when the CLI withdraws a permission request, and the run goes on',
  { skip, timeout: 30_000 },
  async (t) => {
    const { server, next, request, payload: event, completed } = await service(t, 'withdrawn');
    const made = await request({ type: 'server.session.create', title: 'Withdrawn' });
    const sessionId = made.type === 'response' ? made.sessionId! : '';
    await request({ type: 'message.send', sessionId, text: 'hello', scenario: 'chat' });
    const payload = (kind: string) => event(sessionId, kind);
    const asked = await next('approval.requested', payload('approval.requested'));
    assert.ok(asked.type === 'session.event' && asked.event.payload.type === 'approval.requested');
    const approvalId = asked.event.payload.approvalId;
    const resolved = await next('approval.resolved', payload('approval.resolved'));
    assert.ok(
      resolved.type === 'session.event' &&
        resolved.event.payload.type === 'approval.resolved' &&
        resolved.event.payload.approvalId === approvalId &&
        !resolved.event.payload.allowed &&
        !resolved.event.payload.expired,
    );
    // At once, not only when the run ends.
    const replied = await next('the reply', payload('text.delta'));
    assert.ok(
      resolved.type === 'session.event' &&
        replied.type === 'session.event' &&
        resolved.event.sequence < replied.event.sequence,
    );
    await next('the run completed', completed(sessionId));
    assert.equal(server.store.get(sessionId).session.activeRun, null);
  },
);

test(
  'a message queued while another session is renamed goes once that is done, and the queue is not paused',
  { skip, timeout: 30_000 },
  async (t) => {
    const { server, send, next, request, completed } = await service(t, 'reply');
    const session = async (title: string) => {
      const made = await request({ type: 'server.session.create', title });
      return made.type === 'response' ? made.sessionId! : '';
    };
    const renamed = await session('Renamed');
    const other = await session('Other');
    // A native session to rename: the run left one.
    await request({ type: 'message.send', sessionId: renamed, text: 'hello', scenario: 'chat' });
    await next('the first run completed', completed(renamed));
    assert.ok(server.store.hasNativeContext(renamed));
    // The message is taken while the native session is being renamed.
    const rename = randomUUID();
    send({ type: 'session.rename', requestId: rename, sessionId: renamed, title: 'New name' });
    const itemId = randomUUID();
    send({ type: 'queue.add', requestId: randomUUID(), sessionId: other, itemId, text: 'queued' });
    await next(
      'the rename answered',
      (message) => message.type === 'response' && message.requestId === rename,
    );
    await next('the queued message answered', completed(other));
    assert.ok(
      server.store
        .get(other)
        .events.some(
          (event) => event.payload.type === 'message.user' && event.payload.text === 'queued',
        ),
    );
    assert.equal(server.store.queue(other).paused, false);
    assert.equal(server.store.queue(other).items.length, 0);
  },
);
