import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, connectDatabase, schema, settings, checkLegacy } from './postgres.mjs';

export function saveSettings(root, mode, input) {
  const [host, port, database, user, ssl, password] = input.split('\n');
  const value =
    mode === 'docker'
      ? {
          mode,
          host: '127.0.0.1',
          port: 15432,
          database: 'cctun',
          user: 'cctun',
          password: randomBytes(32).toString('hex'),
          ssl: false,
        }
      : { mode, host, port: Number(port), database, user, ssl: ssl === 'yes', password };
  if (!settings.safeParse(value).success)
    throw new Error('请核对 PostgreSQL 地址、端口、库名、用户名和密码。');
  const path = join(root, 'postgres.json');
  if (existsSync(path)) throw new Error('已有数据库配置。');
  writeFileSync(path, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx', flush: true });
}

export async function migrate(db, path) {
  // Only the explicit offline import command opens a legacy database.
  const { DatabaseSync } = await import('node:sqlite');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw new Error('旧库权限不安全。');
  const old = new DatabaseSync(path, { readOnly: true });
  try {
    await db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(17890, 1)');
      if ((await tx.query('SELECT migrated FROM cctun_console')).rows[0].migrated)
        throw new Error('此数据库已完成迁移。');
      for (const table of ['accounts', 'budgets', 'audit']) {
        if ((await tx.query(`SELECT 1 FROM cctun_${table} LIMIT 1`)).rows.length)
          throw new Error('请使用空的 PostgreSQL 目标库。');
      }
      old.exec('BEGIN');
      for (const [table, columns] of [
        ['accounts', 'name,role,workspace,salt,hash,invite,expires,disabled,generation'],
        ['budgets', 'id,cents,revision'],
        ['audit', 'time,actor,role,action,id,status'],
      ]) {
        const names = columns.split(',');
        const statement = `INSERT INTO cctun_${table} (${columns}) VALUES (${names.map((_, i) => '$' + (i + 1)).join(',')})`;
        for (const row of old
          .prepare(`SELECT ${columns} FROM ${table}${table === 'audit' ? ' ORDER BY seq' : ''}`)
          .iterate())
          await tx.query(
            statement,
            names.map((k) => row[k]),
          );
      }
      await tx.query('UPDATE cctun_console SET migrated=true');
    });
  } finally {
    old.close();
  }
}

if (import.meta.main) {
  const [action, root, arg, backend] = process.argv.slice(2);
  const file = join(root, 'team.json');
  try {
    if (action === 'save')
      saveSettings(root, arg, arg === 'external' ? readFileSync(0, 'utf8') : '');
    else if (action === 'mode') console.log(config(root).mode);
    else if (action === 'secret') {
      const { mode, password } = config(root);
      if (mode !== 'docker') throw new Error('非托管数据库。');
      const path = join(root, '.postgres-password');
      writeFileSync(path + '.tmp', password + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(path + '.tmp', path);
    } else if (action === 'backup') {
      const { backupDatabase } = await import('./backup-db.mjs');
      await backupDatabase(
        root,
        arg,
        JSON.parse(readFileSync(file, 'utf8')).domain,
        backend === 'sqlite',
      );
    } else if (['check', 'upgrade', 'migrate'].includes(action)) {
      const db = await connectDatabase(root);
      try {
        await schema(db, JSON.parse(readFileSync(file, 'utf8')).domain);
        if (
          action === 'migrate' ||
          (action === 'upgrade' &&
            existsSync(file + '.console.sqlite') &&
            !(await db.query('SELECT migrated FROM cctun_console')).rows[0].migrated)
        ) {
          await migrate(db, file + '.console.sqlite');
          console.log('已导入旧后台数据库。');
        }
        await checkLegacy(db, file);
      } finally {
        await db.close();
      }
    } else throw new Error('未知操作。');
  } catch (error) {
    console.error(
      'PostgreSQL 配置或迁移失败。请检查数据库连接、权限、域名及迁移状态。',
      error.code ?? '',
    );
    process.exitCode = 1;
  }
}
