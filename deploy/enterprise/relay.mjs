// Only the relay joins the egress network. Both TCP destinations are fixed by deployment.
import { createServer, connect, isIP } from 'node:net';
import { connect as secure } from 'node:tls';
import { lookup } from 'node:dns/promises';

function listen(address, port, dial) {
  createServer((client) => {
    const target = dial();
    client.on('error', () => target.destroy());
    target.on('error', () => client.destroy());
    client.on('close', () => target.destroy());
    target.on('close', () => client.destroy());
    client.pipe(target).pipe(client);
  }).listen(port, address);
}
const upstream = new URL(process.env.UPSTREAM);
const tls = upstream.protocol === 'https:';
const options = { host: upstream.hostname, port: Number(upstream.port || (tls ? 443 : 80)) };
// Resolve a network-scoped alias so the upstream tunnel is never exposed on the public bridge.
const { address } = await lookup('egress-only', { family: 4 });
listen(address, 3128, () =>
  tls
    ? secure({ ...options, servername: isIP(upstream.hostname) ? undefined : upstream.hostname })
    : connect(options),
);
listen('0.0.0.0', 8787, () => connect(8787, 'proxy'));
