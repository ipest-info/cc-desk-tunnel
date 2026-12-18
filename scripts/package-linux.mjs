import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as electronBuild, Platform, Arch } from 'electron-builder';
import {
  cctunResource,
  checkCctun,
  posixService,
  stageCctun,
  stageDesktop,
} from './package-desktop.mjs';

// Builds the Linux package: a .deb for x64, made for and tried on the current Ubuntu LTS. Like the macOS
// package it carries no OpenSSH or shell of its own: the SSH service runs inside the program, with the
// user's shell and the system's sftp-server, which the package asks for. It cannot upgrade itself. It carries cctun, as
// its own package has it, which the client links into ~/.local/bin when it starts (apps/desktop/electron/cctun.mjs).
const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--dir')) throw new Error('Usage: npm run package:linux -- [--dir]');
if (process.platform !== 'linux' || process.arch !== 'x64')
  throw new Error('Build the Linux x64 package on Linux x64.');
const unpacked = args.includes('--dir');
const app = join(root, '.local/linux-package/app');
const output = join(root, 'artifacts/linux');
const program = join(output, 'linux-unpacked/cc-tunnel');
await stageDesktop(root, app, {
  description: 'Linux client for a native remote Claude Code session',
  ...posixService,
});
const version = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')).version;
const cctun = join(root, '.local/linux-package/cctun');
rmSync(cctun, { recursive: true, force: true });
await stageCctun(root, cctun, { version, desktop: true });
const electron = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8'));
const results = await electronBuild({
  targets: Platform.LINUX.createTarget(unpacked ? 'dir' : 'deb', Arch.x64),
  publish: 'never',
  config: {
    appId: 'io.github.cctunnel.desktop',
    productName: 'CC Tunnel',
    electronVersion: electron.version,
    electronDist: join(root, 'node_modules/electron/dist'),
    directories: { app, output },
    npmRebuild: false,
    asar: true,
    files: ['package.json', 'electron/**', 'dist/**', 'node_modules/**'],
    extraResources: [cctunResource(cctun)],
    linux: {
      target: 'deb',
      executableName: 'cc-tunnel',
      category: 'Development',
      icon: join(root, 'apps/desktop/electron/icon.png'),
      maintainer: 'CC Tunnel contributors <cc-tunnel@users.noreply.github.com>',
      artifactName: 'CC-Tunnel-${version}-linux-${arch}.${ext}',
    },
    deb: {
      // What Electron needs, as electron-builder lists it by default, and the SFTP server, which comes
      // without the SSH daemon and starts no service.
      depends: [
        'libgtk-3-0',
        'libnotify4',
        'libnss3',
        'libxss1',
        'libxtst6',
        'xdg-utils',
        'libatspi2.0-0',
        'libuuid1',
        'libsecret-1-0',
        'openssh-client',
        'openssh-sftp-server',
      ],
      // The interface is in Chinese, which a system set up in another language may have no font for.
      recommends: ['fonts-noto-cjk'],
    },
  },
});
// The cctun it carries runs.
checkCctun(join(output, 'linux-unpacked/resources/cctun/bin/cctun'), version);
// Started offline before it counts as built, where there is a screen to start it on. What is started is the
// unpacked program, whose sandbox the installed package sets up; scripts/smoke-posix-package.mjs can be run
// on the installed one as well.
if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
  execFileSync(
    process.execPath,
    [join(root, 'scripts/smoke-posix-package.mjs'), program, '--no-sandbox'],
    { cwd: root, stdio: 'inherit', env: { ...process.env, NATIVE_TEST_CONFIG: '' } },
  );
else console.log('Not started: no display. Run it under xvfb-run to have it checked.');
for (const path of results.filter((path) => path.endsWith('.deb')))
  console.log(
    `${createHash('sha256').update(readFileSync(path)).digest('hex')}  ${basename(path)}`,
  );
console.log(`Linux package: ${results.join(', ') || program}`);
console.log(
  'No service token, OAuth data, local history, test fixtures or source repository included.',
);
