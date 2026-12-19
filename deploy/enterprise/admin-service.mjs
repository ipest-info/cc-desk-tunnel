import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { certificate } from './tls.mjs';
import { startAdmin } from './admin.mjs';
import { createTeam } from './team.mjs';
import { plan } from './runtime.mjs';

function privatePath(path, directory) {
  const stat = lstatSync(path);
  if (
    !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077
  )
    throw new Error(`请检查目录或文件的属主及私有权限 ${path}`);
}
export function initialize(root, domain) {
  const data = { domain, networks: {}, employees: [] };
  plan(data);
  if (!existsSync(root)) mkdirSync(root, { mode: 0o700 });
  privatePath(root, true);
  const file = join(root, 'team.json');
  if (existsSync(file)) {
    privatePath(file, false);
    const old = JSON.parse(readFileSync(file, 'utf8'));
    plan(old, { legacy: true });
    if (old.domain !== domain) throw new Error('已有清单使用其他域名，已停止安装并保留原数据。');
    if (old.employees.some((e) => e.port === 17890))
      throw new Error('员工端口与管理端口 17890 冲突。');
  } else {
    if (existsSync(file + '.console.sqlite')) throw new Error('检测到已有数据库，请先恢复原清单。');
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  }
  const keys = join(root, 'keys');
  if (!existsSync(keys)) mkdirSync(keys, { mode: 0o700 });
  privatePath(keys, true);
  return file;
}
export async function serve(root, runDir, port = 17890, database) {
  privatePath(root, true);
  privatePath(runDir, true);
  const file = join(root, 'team.json');
  privatePath(file, false);
  const team = createTeam({ file, root });
  const address = join(runDir, 'admin-url');
  const { server, url } = await startAdmin(team.list().rows, team.execute, team, {
    port,
    https: {
      domain: team.list().domain,
      tls: certificate(join(root, '.admin-tls'), team.list().domain),
    },
    database,
  });
  try {
    writeFileSync(address + '.tmp', url + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(address + '.tmp', address);
  } catch (error) {
    server.close();
    throw error;
  }
  server.once('initialized', () => {
    try {
      writeFileSync(address, new URL(url).origin + '/\n', { mode: 0o600 });
    } catch {
      console.error('无法更新本机登录地址文件。初始化链接已失效，请直接访问登录页。');
    }
  });
  server.once('close', () => rmSync(address, { force: true }));
  return server;
}
if (import.meta.main) {
  const [action, root, domain] = process.argv.slice(2);
  if (action === 'prepare') initialize(root, domain);
  else if (action === 'serve' && process.platform === 'linux' && process.getuid() === 0) {
    const server = await serve('/srv/cctun-workspaces', '/run/cctun-admin');
    const stop = async () => {
      setTimeout(() => process.exit(1), 170_000).unref();
      server.close();
      await server.drain();
      process.exit(0);
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  } else throw new Error('请通过安装脚本或 systemd 启动管理服务。');
}
