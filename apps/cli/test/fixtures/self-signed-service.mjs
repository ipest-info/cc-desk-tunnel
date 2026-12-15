// A stand-in service behind the self-signed test certificate, as an installation without a domain is: it signs in
// whatever token it is given. `fingerprint` is its certificate's, as `manage.sh connection` prints it.
import { X509Certificate, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION } from '@cc-desk-tunnel/protocol';
import { defaultCertificate } from '../../../server/test/fixtures/web-certificates.ts';

export async function selfSignedService(t) {
  const https = createServer(defaultCertificate);
  const wss = new WebSocketServer({ server: https, path: '/ws' });
  https.listen(0, '127.0.0.1');
  await once(https, 'listening');
  wss.on('connection', (socket) =>
    socket.once('message', () =>
      socket.send(
        JSON.stringify({
          type: 'ready',
          protocolVersion: PROTOCOL_VERSION,
          connectionId: randomUUID(),
          adapter: 'claude-code',
          version: '0.3.25',
          sessions: [],
          projects: [],
          serverDeviceId: randomUUID(),
        }),
      ),
    ),
  );
  t.after(async () => {
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => https.close(resolve));
  });
  return {
    url: `wss://127.0.0.1:${https.address().port}/ws`,
    fingerprint: new X509Certificate(defaultCertificate.cert).fingerprint256,
  };
}
