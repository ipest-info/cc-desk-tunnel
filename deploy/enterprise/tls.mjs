import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSecureContext, rootCertificates } from 'node:tls';
import { join } from 'node:path';

const current = (cert, now = Date.now()) =>
  now >= Date.parse(cert.validFrom) && now < Date.parse(cert.validTo);
const signedBy = (cert, issuer) => !!cert.checkIssued(issuer) && cert.verify(issuer.publicKey);

// Browsers and the desktop client verify the whole chain. A file with only the leaf, or with
// intermediates out of order, passes a check of the leaf alone and the local health check
// (which trusts the served file itself), then fails on every employee device.
export function certificate(directory, domain, warn = console.error) {
  const cert = readFileSync(join(directory, 'fullchain.pem'));
  const key = readFileSync(join(directory, 'privkey.pem'));
  const chain = (
    cert.toString().match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []
  ).map((pem) => new X509Certificate(pem));
  const [leaf] = chain;
  if (!leaf || !leaf.checkHost(domain) || !current(leaf))
    throw new Error('证书未覆盖后台域名或不在有效期内。');
  if (!leaf.checkPrivateKey(createPrivateKey(key))) throw new Error('私钥与证书不匹配。');
  for (let i = 1; i < chain.length; i++) {
    if (!signedBy(chain[i - 1], chain[i]))
      throw new Error(
        '证书链顺序错误或混入了无关证书，请使用 CA 提供的完整证书链（fullchain.pem）。',
      );
    if (!current(chain[i])) throw new Error('证书链中的中间证书已过期。');
  }
  const last = chain.at(-1);
  if (
    !signedBy(last, last) &&
    !rootCertificates.some((pem) => signedBy(last, new X509Certificate(pem)))
  )
    warn(
      '提示：证书链没有连到常见的公共根证书。使用公共 CA 时请改用 fullchain.pem；使用企业内部 CA 时，请确认员工设备已信任该根证书。',
    );
  const tls = { cert, key, minVersion: 'TLSv1.2' };
  createSecureContext(tls);
  return tls;
}
if (import.meta.main) certificate(process.argv[2], process.argv[3]);
