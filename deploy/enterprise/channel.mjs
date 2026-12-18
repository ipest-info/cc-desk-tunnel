import { connect } from 'node:net';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Never forward a public connection to an arbitrary loopback service, even after a workspace stops.
export function localChannel(root, id, port) {
  if (!/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/.test(id) || !Number.isInteger(port))
    throw new Error('Invalid route');
  const dir = join(root, id);
  if (!lstatSync(dir).isDirectory() || existsSync(join(dir, '.disabled')))
    throw new Error('Unavailable');
  const saved = JSON.parse(readFileSync(join(dir, 'workspace.json'), 'utf8'));
  const socket = join(dir, 'gateway', 'web.sock');
  if (
    saved.id !== id ||
    saved.httpsPort !== port ||
    !lstatSync(join(dir, 'gateway')).isDirectory() ||
    !lstatSync(socket).isSocket()
  )
    throw new Error('Unavailable');
  return connect(socket);
}
if (import.meta.main) {
  const socket = localChannel('/srv/cctun-workspaces', process.argv[2], Number(process.argv[3]));
  process.stdin.pipe(socket).pipe(process.stdout);
  socket.on('error', () => socket.destroy());
  socket.once('close', () => process.stdin.destroy());
}
