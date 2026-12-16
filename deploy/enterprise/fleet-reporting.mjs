import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { ZodError } from 'zod';
import { ReportError, signHeartbeat } from './fleet-store.mjs';

const route = '/v1/heartbeat';
const limit = 4096;

// Keep ingestion separate from both the operator console and the Docker host.
export async function startReceiver(store, port = 0) {
  const server = createServer(
    { requestTimeout: 10000, headersTimeout: 5000, connectionsCheckingInterval: 1000 },
    async (req, res) => {
      const finish = (code) => {
        res.writeHead(code, { 'Cache-Control': 'no-store', Connection: 'close' });
        res.end();
      };
      if (req.url !== route || req.method !== 'POST') return finish(404);
      if (req.headers['content-type'] !== 'application/json' || req.headers['content-encoding'])
        return finish(415);
      if (Number(req.headers['content-length']) > limit) return finish(413);
      try {
        const chunks = [];
        let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > limit) return finish(413);
          chunks.push(chunk);
        }
        store.receive(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        finish(204);
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof ZodError) return finish(400);
        if (error instanceof ReportError) return finish(403);
        finish(503);
      }
    },
  );
  server.maxConnections = 64;
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  server.once('close', () => store.close());
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

export function reportingEndpoint(origin) {
  const url = new URL(origin);
  if (
    url.origin !== origin.replace(/\/$/, '') ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw new Error('Supply an HTTPS origin or http://127.0.0.1:PORT for local testing');
  return new URL(route, url);
}

class TemporaryFailure extends Error {}
async function post(endpoint, packet, signal) {
  let status;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packet),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      redirect: 'manual',
    });
    status = response.status;
    await response.body?.cancel();
  } catch {
    throw new TemporaryFailure('Cannot reach report receiver');
  }
  if (status === 204) return;
  if (status === 408 || status === 429 || status >= 500)
    throw new TemporaryFailure(`Receiver busy (${status})`);
  throw new Error(`Report rejected (${status}). Check endpoint, registration and clocks.`);
}

// One sample in flight per node. A retry always sends a fresh signed snapshot.
export async function reportNode({
  dir,
  origin,
  sample,
  repeat = false,
  signal = new AbortController().signal,
  sleep = wait,
  log = console.log,
}) {
  const endpoint = reportingEndpoint(origin);
  let failures = 0;
  while (!signal.aborted) {
    let delay = 60000;
    try {
      const metrics = await sample();
      if (signal.aborted) return;
      await post(endpoint, signHeartbeat(dir, metrics), signal);
      if (!repeat || failures) log('Report accepted');
      failures = 0;
    } catch (error) {
      if (signal.aborted) return;
      if (!repeat || !(error instanceof TemporaryFailure)) throw error;
      delay = Math.min(60000, 5000 * 2 ** Math.min(failures++, 4));
      log(`${error.message}. Retrying in ${delay / 1000}s`);
    }
    if (!repeat) return;
    try {
      await sleep(delay, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}
