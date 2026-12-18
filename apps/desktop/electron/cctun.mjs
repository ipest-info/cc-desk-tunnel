import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as files from 'node:fs';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { delimiter, join, posix } from 'node:path';
import { failure } from './failure.cjs';

// A session opened in cctun, the terminal client, from the desktop client: cctun is a program of its own, spoken to
// through its command line alone. It is signed in to the service this window is connected to, with the token the
// window holds, then opens the session in a terminal window of the system's.

// Where cctun is: the one this client carries (`own`), which is of its release; else on the PATH, else where its install
// script puts it, as a client started before cctun was installed has the PATH from before.
export function locate(
  { platform = process.platform, env = process.env, home = homedir(), own } = {},
  exists = existsSync,
) {
  if (own && exists(own)) return own;
  const windows = platform === 'win32';
  const installed = windows
    ? join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Programs', 'cctun')
    : join(home, '.local', 'bin');
  return [...(env.PATH ?? env.Path ?? '').split(windows ? ';' : delimiter), installed]
    .filter(Boolean)
    .map((directory) => join(directory, windows ? 'cctun.cmd' : 'cctun'))
    .find((file) => exists(file));
}

// The cctun a macOS or Linux client carries (`own`) becomes the user's `cctun`: ~/.local/bin/cctun, where cctun's own
// install script links it (apps/cli/install/install.sh). A client installed takes the place of a cctun installed on its
// own there, as the Windows installer puts its cctun ahead of that one on the PATH: the link goes to this one when it
// goes to a cctun package or to nothing that is left; a file or a link of the user's own is left alone. A Mac client
// runs from a place of the moment when started from its disk image or from where it was downloaded, and links
// nothing then: it is in the Applications folder that it stays. There the mark of the download goes from the cctun it
// carries, as the install script takes it from its own, lest the system refuse its Node when started from a terminal.
// ~/.local/bin goes on the PATH as that script puts it there, once, for the shells started from then on.
export function linkCctun(
  {
    platform = process.platform,
    home = homedir(),
    own,
    application,
    env = process.env,
    shell = env.SHELL || userInfo().shell || '',
  },
  fs = files,
) {
  const { delimiter, dirname, join, resolve, sep } = posix;
  if (platform === 'win32' || !own || !fs.existsSync(own)) return { linked: false, reason: 'none' };
  if (
    platform === 'darwin' &&
    (!application ||
      application.includes('/AppTranslocation/') ||
      ![`/Applications/`, join(home, 'Applications') + '/'].some((folder) =>
        application.startsWith(folder),
      ))
  )
    return { linked: false, reason: 'not-in-applications' };
  if (platform === 'darwin')
    try {
      execFileSync('xattr', ['-dr', 'com.apple.quarantine', dirname(dirname(own))], {
        stdio: 'ignore',
      });
    } catch {}
  const bin = join(home, '.local', 'bin');
  const link = join(bin, 'cctun');
  let current;
  try {
    current = fs.lstatSync(link);
  } catch {}
  if (current && !current.isSymbolicLink()) return { linked: false, reason: 'taken', path: link };
  if (current) {
    const target = resolve(bin, fs.readlinkSync(link));
    const cctunPackage = [
      `${sep}.local${sep}share${sep}cctun${sep}`,
      `${sep}resources${sep}cctun${sep}`,
    ].some((part) => target.includes(part) && target.endsWith(join('bin', 'cctun')));
    if (target !== own && !cctunPackage && fs.existsSync(target))
      return { linked: false, reason: 'taken', path: link };
  }
  if (!current || resolve(bin, fs.readlinkSync(link)) !== own) {
    fs.mkdirSync(bin, { recursive: true });
    const next = `${link}.${process.pid}`;
    fs.rmSync(next, { force: true });
    fs.symlinkSync(own, next);
    fs.renameSync(next, link);
  }
  const path = (env.PATH ?? '').split(delimiter);
  if (platform === 'darwin' || !path.includes(bin)) {
    const line = 'export PATH="$HOME/.local/bin:$PATH"';
    const rc = join(
      home,
      shell.endsWith('/zsh')
        ? '.zshrc'
        : shell.endsWith('/bash')
          ? platform === 'darwin'
            ? '.bash_profile'
            : '.bashrc'
          : '.profile',
    );
    let text = '';
    try {
      text = fs.readFileSync(rc, 'utf8');
    } catch {}
    if (!text.includes(line)) fs.appendFileSync(rc, `\n# cctun\n${line}\n`);
  }
  return { linked: true, path: link };
}

// What goes on a command line here is a path, a session ID and an address: quoted for the shell that reads it. An
// address with a character that would still mean something to it is refused before (see `openSession`).
const quoted = (text) => `"${text}"`;
const shellQuoted = (text) => `'${text.replaceAll("'", `'\\''`)}'`;
// A .cmd runs through cmd.exe, which takes the command line as written.
function windowsCommand(env, line) {
  return {
    file: env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true },
  };
}

// cctun run without a window, its output read: `input` goes to its standard input.
function run(cctun, args, system, input) {
  const {
    file,
    args: list,
    options,
  } = system.platform === 'win32'
    ? windowsCommand(system.env, [cctun, ...args].map(quoted).join(' '))
    : { file: cctun, args, options: {} };
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      list,
      { ...options, env: system.env, windowsHide: true, timeout: 60_000, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        const said = stderr.trim().split('\n').at(-1);
        reject(
          said
            ? failure('desktop:cctun.said', { said })
            : failure('desktop:cctun.failed', { reason: error.message }),
        );
      },
    );
    // cctun may end before it reads, as `--version` does, which closes the pipe: how it ended tells the outcome.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// A terminal window of the system's running cctun with `args` in `cwd`. Should cctun end with an error, the window
// waits for a key, for what it said to be read.
export function terminalCommand({ platform, env }, cctun, args, cwd, exists = existsSync) {
  if (platform === 'win32')
    return windowsCommand(env, `${[cctun, ...args].map(quoted).join(' ')} || pause`);
  const script = `cd ${shellQuoted(cwd)} && ${[cctun, ...args].map(shellQuoted).join(' ')} || read -r _`;
  // A .command file is Terminal's to run, which asks for no permission as telling Terminal what to do would. It
  // holds no token, and is gone once read.
  if (platform === 'darwin') {
    const path = join(tmpdir(), `cctun-open-${randomUUID()}.command`);
    return {
      file: 'open',
      args: ['-a', 'Terminal', path],
      options: {},
      script: { path, text: `#!/bin/sh\nrm -f "$0"\n${script}\n` },
    };
  }
  // Linux has no one terminal: the one the system names its default, else the common ones.
  const terminals = [
    ['x-terminal-emulator', '-e'],
    ['gnome-terminal', '--'],
    ['konsole', '-e'],
    ['xfce4-terminal', '-x'],
    ['xterm', '-e'],
  ];
  for (const [name, flag] of terminals) {
    const file = (env.PATH ?? '')
      .split(delimiter)
      .filter(Boolean)
      .map((directory) => join(directory, name))
      .find((path) => exists(path));
    if (file) return { file, args: [flag, 'sh', '-c', script], options: {} };
  }
  throw failure('desktop:cctun.noTerminal');
}

function launch({ file, args, options, script }, system, cwd) {
  if (script) writeFileSync(script.path, script.text, { mode: 0o700 });
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      ...options,
      cwd,
      env: system.env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', (error) =>
      reject(failure('desktop:cctun.terminalFailed', { reason: error.message })),
    );
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// `missing` when cctun is not installed, `outdated` when it is not of this client's release, which is the service's;
// the window then says how to install it. Anything else that goes wrong is thrown, in words for the user.
export async function openSession(
  { url, fingerprint, token, sessionId, projectPath },
  { version, platform = process.platform, env = process.env, home = homedir(), own },
) {
  if (
    !uuid.test(sessionId) ||
    !/^wss?:\/\/[^\s"'%^&|<>`$\\]+$/.test(url) ||
    !/^[0-9A-Fa-f:]*$/.test(fingerprint ?? '')
  )
    throw failure('desktop:cctun.badAddress');
  const system = { platform, env, home, own };
  const cctun = locate(system);
  if (!cctun) return { status: 'missing' };
  const installed = (await run(cctun, ['--version'], system)).trim().replace(/^cctun\s+/, '');
  if (installed !== version) return { status: 'outdated', installed };
  // The window's token reaches cctun on its standard input, never on a command line, and is saved there for cctun to
  // open the session with, and for cctun run here later. It is in use by this window's connection, so cctun is not
  // made to connect only to check it.
  await run(
    cctun,
    [
      'login',
      url,
      ...(fingerprint ? ['--fingerprint', fingerprint] : []),
      '--token-stdin',
      '--no-verify',
    ],
    system,
    token,
  );
  const cwd = projectPath && existsSync(projectPath) ? projectPath : home;
  await launch(
    terminalCommand(system, cctun, ['open', sessionId, '--server', url], cwd),
    system,
    cwd,
  );
  return { status: 'opened' };
}
