import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { downloads, version } from './help.js';
import { releaseFiles } from '../../scripts/release-manifest.mjs';

// The download page names the release of this repository by the version the clients carry, and each of its
// links is a file that release has: an employee downloading from it gets a client of the service's protocol.
test('the download page links the release of the clients built from this code', () => {
  const desktop = JSON.parse(
    readFileSync(new URL('../../apps/desktop/package.json', import.meta.url), 'utf8'),
  );
  assert.equal(version, desktop.version);
  const release = 'https://github.com/ipest-info/cc-desk-tunnel/releases/';
  const files = [...releaseFiles(version), 'SHA256SUMS'];
  const links = downloads
    .flatMap(([, , items]) => items.map(([, href]) => href))
    .filter(
      (href) => !href.startsWith('https://roxybrowser.com/') && !href.startsWith('/client-guides/'),
    );
  assert.equal(links.length, 11);
  for (const href of links) {
    if (href === `${release}tag/v${version}`) continue;
    const prefix = `${release}download/v${version}/`;
    assert.ok(href.startsWith(prefix), href);
    assert.ok(files.includes(href.slice(prefix.length)), href);
  }
});
