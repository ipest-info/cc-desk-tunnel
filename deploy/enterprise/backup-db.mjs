import { closeSync, openSync, renameSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { config, connectDatabase } from './postgres.mjs';

// Feed the password through stdin rather than including it in docker inspect or argv.
export function dumpCommand(connection, major) {
  const { mode, host, port, database, user, password, ssl } = connection;
  if (mode === 'docker')
    return { args: ['exec', 'cctun-admin-postgres', 'pg_dump', '-U', 'cctun', '-Fc', 'cctun'] };
  if (!Number.isInteger(major) || major < 10 || /[\r\n]/.test(password))
    throw new Error('请检查数据库版本和密码格式。');
  const env = {
    PGHOST: host,
    PGPORT: String(port),
    PGDATABASE: database,
    PGUSER: user,
    PGSSLMODE: ssl ? 'verify-full' : 'disable',
    PGCONNECT_TIMEOUT: '10',
  };
  if (ssl) env.PGSSLROOTCERT = '/etc/ssl/certs/ca-certificates.crt';
  return {
    args: [
      'run',
      '--rm',
      '--network',
      'host',
      '-i',
      ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      `postgres:${major}-alpine`,
      'sh',
      '-ec',
      'IFS= read -r PGPASSWORD; export PGPASSWORD; exec pg_dump -w -Fc',
    ],
    input: password + '\n',
  };
}
export async function backupDatabase(root, destination, domain, legacy) {
  const db = await connectDatabase(root);
  try {
    const exists = (await db.query("SELECT to_regclass('cctun_console') IS NOT NULL AS found"))
      .rows[0].found;
    if (!exists && !legacy) throw new Error('未找到原管理数据库，已停止升级。');
    if (exists) {
      const meta = (await db.query('SELECT domain, migrated FROM cctun_console')).rows[0];
      if (legacy && meta?.migrated)
        throw new Error('旧服务已恢复运行，请核对上次导入的 PostgreSQL 数据后再迁移。');
      if (meta?.domain !== domain) throw new Error('数据库与当前域名不匹配。');
      await db.query('SELECT 1 FROM cctun_accounts, cctun_budgets, cctun_audit LIMIT 0');
    }
    const major = Math.floor(
      Number((await db.query('SHOW server_version_num')).rows[0].server_version_num) / 10000,
    );
    const { args, input } = dumpCommand(config(root), major);
    const tmp = destination + '.partial';
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      const result = spawnSync('docker', args, { stdio: ['pipe', fd, 'inherit'], input });
      if (result.status !== 0 || !statSync(tmp).size) throw new Error('pg_dump 备份失败。');
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, destination);
  } finally {
    await db.close();
  }
}
