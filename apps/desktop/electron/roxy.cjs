const http = require('node:http');

// No global proxy, redirects, arbitrary paths or launch options. Discard all browser details.
// A key is supplied for this operation only. It never appears in URLs or return values.
function local(port, target, token) {
  const body = target ? JSON.stringify(target) : undefined;
  return new Promise((resolve) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        path: target ? '/browser/open' : '/health',
        method: target ? 'POST' : 'GET',
        agent: false,
        headers: body
          ? { token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          : { token },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy();
          resolve([401, 403].includes(response.statusCode) ? 'denied' : 'unavailable');
          return;
        }
        let length = 0;
        const chunks = [];
        response.on('error', () => resolve('unavailable'));
        response.on('data', (chunk) => {
          length += chunk.length;
          if (length > 65536) {
            response.destroy();
            resolve('unavailable');
            return;
          }
          chunks.push(chunk);
        });
        response.once('end', () => {
          try {
            const { code } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(code === 0 ? 'ok' : 'denied');
          } catch {
            resolve('unavailable');
          }
        });
      },
    );
    const timer = setTimeout(
      () => {
        resolve('timeout');
        request.destroy();
      },
      target ? 60000 : 3000,
    );
    request.once('close', () => clearTimeout(timer));
    request.once('error', () => resolve('unavailable'));
    request.end(body);
  });
}

const opening = new Set();
async function roxyAction(input, confirm, call = local) {
  if (!input || !Number.isInteger(input.port) || input.port < 1024 || input.port > 65535)
    return 'invalid';
  const { action, port, workspaceId, dirId, token } = input;
  if (typeof token !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(token)) return 'invalid';
  if (action === 'health') return call(port, undefined, token);
  if (
    action !== 'open' ||
    typeof workspaceId !== 'string' ||
    !/^[1-9]\d{0,15}$/.test(workspaceId) ||
    typeof dirId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(dirId)
  )
    return 'invalid';
  const key = `${port}/${workspaceId}/${dirId}`;
  if (opening.has(key)) return 'busy';
  opening.add(key);
  try {
    if (!(await confirm({ workspaceId, dirId, port }))) return 'cancelled';
    const health = await call(port, undefined, token);
    if (health !== 'ok') return health;
    const result = await call(port, { workspaceId, dirId }, token);
    return result === 'ok' ? 'opened' : result === 'denied' ? 'denied' : 'uncertain';
  } finally {
    opening.delete(key);
  }
}
module.exports = { roxyAction };
