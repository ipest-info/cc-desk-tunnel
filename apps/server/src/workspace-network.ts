import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { WorkspaceNetwork } from '@cc-desk-tunnel/protocol';

// The same probe runs from an employee's service and via docker compose exec for admins.
// Disable curlrc before all other options. No redirects, body, model request or login data.
export const probeCommand = [
  '/usr/bin/curl',
  '-q',
  '--silent',
  '--head',
  '--max-time',
  '12',
  '--output',
  '/dev/null',
  '--write-out',
  '%{http_connect}:%{http_code}',
  'https://api.anthropic.com/',
];
const proxyRejected = /^(?:407:\d{3}|(?:000:)?407)$/;
// The proxy answered CONNECT with an error (403 by policy, 502 when its own upstream failed): curl exits
// 56 and prints the CONNECT status. Not a fault of the workspace or of the destination.
const tunnelRefused = /^[3-5]\d\d:000$/;
export function probeHttp(output: string) {
  if (proxyRejected.test(output.trim()))
    throw Object.assign(new Error('Proxy authentication failed'), { stdout: output });
  const match = /^(?:(?:000|2\d\d):)?([1-5]\d\d)$/.exec(output.trim());
  if (!match) throw new Error('No HTTP response');
  return Number(match[1]);
}
export function probeFailure(error: unknown) {
  const { code, stdout } = (error ?? {}) as { code?: unknown; stdout?: unknown };
  if (typeof stdout === 'string' && proxyRejected.test(stdout.trim())) return 'proxy-auth';
  if (typeof stdout === 'string' && tunnelRefused.test(stdout.trim())) return 'proxy-refused';
  const failures = {
    5: 'proxy-dns',
    6: 'dns',
    7: 'connect',
    28: 'timeout',
    35: 'tls',
    60: 'certificate',
  } as const;
  return typeof code === 'number' ? (failures[code as keyof typeof failures] ?? 'check') : 'check';
}
const execute = promisify(execFile);
async function runProbe() {
  const [file, ...args] = probeCommand;
  const { stdout } = await execute(file, args, {
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 4096,
  });
  return stdout;
}
// Concurrent requests share a single child process. Briefly reuse its actual measurement time.
export function workspaceProbe(run = runProbe) {
  let active: Promise<WorkspaceNetwork> | undefined;
  let last: WorkspaceNetwork | undefined;
  async function measure(): Promise<WorkspaceNetwork> {
    try {
      const http = probeHttp(await run());
      return { status: 'reachable', http, checkedAt: Date.now() };
    } catch (error) {
      return {
        status: 'failed',
        stage: probeFailure(error),
        checkedAt: Date.now(),
      };
    }
  }
  return async () => {
    if (last && Date.now() - last.checkedAt < 3000) return last;
    active ??= measure();
    last = await active;
    active = undefined;
    return last;
  };
}
