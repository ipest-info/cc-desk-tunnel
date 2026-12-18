import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { downloads, setupSteps, version } from './help.js';
import { roxyFiles } from './client-guides/roxy-files.mjs';
import { releaseFiles } from '../../scripts/release-manifest.mjs';

// The download page names the release of this repository by the version the clients carry, and each of its
// links is a file that release has: an employee downloading from it gets a client of the service's protocol.
test('the download page links the release of the clients built from this code', () => {
  const desktop = JSON.parse(
    readFileSync(new URL('../../apps/desktop/package.json', import.meta.url), 'utf8'),
  );
  assert.equal(version, desktop.version);
  const release = 'https://github.com/ipest-info/cc-tunnel/releases/';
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

test('workspace and offline guides only reference screenshots shipped in the toolkit', () => {
  const images = roxyFiles.filter((name) => name.startsWith('images/')).sort();
  for (const name of ['README.md', 'README.en.md']) {
    const md = readFileSync(new URL(`client-guides/roxy/${name}`, import.meta.url), 'utf8');
    const used = Array.from(md.matchAll(/!\[[^\]]*\]\((images\/[^)]+)\)/g), (match) => match[1]);
    assert.deepEqual(used.sort(), images, name);
  }
  for (const mode of ['terminal', 'api-key']) {
    const steps = setupSteps({
      id: 'example',
      host: 'team.example.org:28001',
      mode,
      browserProxy: 'Branch 2',
    });
    assert.equal(steps.length, mode === 'terminal' ? 6 : 3);
    assert.match(steps[1].lines.join(' '), /wss:\/\/team\.example\.org:28001\/ws/);
    for (const step of steps)
      if (step.image) assert.ok(images.includes(`images/${step.image}.png`));
    if (mode === 'terminal') assert.match(steps[3].lines.join(' '), /Branch 2/);
    else assert.doesNotMatch(JSON.stringify(steps), /Branch 2|\/login|roxy\.zip/);
  }
});
