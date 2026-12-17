import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import { join } from 'node:path';

export function certificate(directory, domain) {
  const cert = readFileSync(join(directory, 'fullchain.pem'));
  const key = readFileSync(join(directory, 'privkey.pem'));
  const leaf = new X509Certificate(cert);
  if (
    !leaf.checkHost(domain) ||
    Date.now() < Date.parse(leaf.validFrom) ||
    Date.now() >= Date.parse(leaf.validTo)
  )
    throw new Error('证书未覆盖后台域名或不在有效期内。');
  if (!leaf.checkPrivateKey(createPrivateKey(key))) throw new Error('私钥与证书不匹配。');
  const tls = { cert, key, minVersion: 'TLSv1.2' };
  createSecureContext(tls);
  return tls;
}
if (import.meta.main) certificate(process.argv[2], process.argv[3]);
