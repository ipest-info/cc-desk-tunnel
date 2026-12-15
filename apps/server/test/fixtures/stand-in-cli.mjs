// A stand-in for Claude Code that speaks its stream-json protocol to the Agent SDK, playing the turn that
// STAND_IN_PLAN names, for what the service does around a turn: when it ends, what comes after it, what the CLI
// withdraws. Each user message is answered with a short reply; plans change how and when.
//   reply       each message answered at once
//   background  the first turn leaves a background task, which ends without a turn of its own; the next message
//               is taken up only after STAND_IN_DELAY milliseconds
//   withdrawn   the turn asks to run a command, then withdraws the request and answers
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const plan = process.env.STAND_IN_PLAN ?? 'reply';
const delay = Number(process.env.STAND_IN_DELAY ?? 0);
const argument = process.argv.find((value) => value.startsWith('--session-id'));
const index = process.argv.indexOf('--session-id');
const sessionId =
  (argument?.includes('=') ? argument.split('=')[1] : index >= 0 ? process.argv[index + 1] : '') ||
  randomUUID();
const write = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const usage = {
  input_tokens: 10,
  output_tokens: 5,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

function reply(uuid, text) {
  write({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
    model: 'stand-in',
    permissionMode: 'default',
    tools: [],
    mcp_servers: [],
    uuid: randomUUID(),
  });
  write({
    type: 'assistant',
    message: {
      id: `msg_${randomUUID()}`,
      role: 'assistant',
      model: 'stand-in',
      content: [{ type: 'text', text }],
      usage,
    },
    parent_tool_use_id: null,
    session_id: sessionId,
    uuid: randomUUID(),
    user_message_uuid: uuid,
  });
}
function result(uuid, text) {
  write({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: text,
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    total_cost_usd: 0,
    usage,
    modelUsage: {},
    permission_denials: [],
    user_message_uuid: uuid,
    session_id: sessionId,
    uuid: randomUUID(),
  });
}
const tasks = (list) =>
  write({
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: list,
    session_id: sessionId,
    uuid: randomUUID(),
  });

let turn = 0;
let work = Promise.resolve();
async function answer(uuid) {
  turn += 1;
  if (plan === 'background' && turn === 1) {
    reply(uuid, 'started');
    tasks([{ task_id: 'task-1', task_type: 'local_bash', description: 'sleep' }]);
    result(uuid, 'started');
    await wait(200);
    tasks([]);
    return;
  }
  if (plan === 'background') await wait(delay);
  if (plan === 'withdrawn') {
    write({
      type: 'system',
      subtype: 'init',
      session_id: sessionId,
      model: 'stand-in',
      permissionMode: 'default',
      tools: [],
      mcp_servers: [],
      uuid: randomUUID(),
    });
    write({
      type: 'control_request',
      request_id: 'permission-1',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: 'ls' },
        tool_use_id: 'toolu_1',
      },
    });
    await wait(300);
    write({ type: 'control_cancel_request', request_id: 'permission-1' });
    await wait(300);
  }
  reply(uuid, `reply ${turn}`);
  result(uuid, `reply ${turn}`);
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.type === 'control_request') {
    const ok = message.request?.subtype === 'initialize';
    write({
      type: 'control_response',
      response: ok
        ? {
            subtype: 'success',
            request_id: message.request_id,
            response: {
              commands: [],
              output_style: 'default',
              available_output_styles: ['default'],
              models: [],
              account: {},
            },
          }
        : { subtype: 'error', request_id: message.request_id, error: 'unsupported' },
    });
  } else if (message.type === 'user') {
    const uuid = message.uuid;
    work = work.then(() => answer(uuid));
  }
});
lines.on('close', () => work.then(() => process.exit(0)));
