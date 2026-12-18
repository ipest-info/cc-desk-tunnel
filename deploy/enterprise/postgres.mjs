import { lstatSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const settings = z.strictObject({
  mode: z.enum(['docker', 'external']),
  host: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9.:-]+$/),
  port: z.int().min(1).max(65535),
  database: z.string().min(1),
  user: z.string().min(1),
  password: z.string().min(1),
  ssl: z.boolean(),
});
export function config(root) {
  const path = join(root, 'postgres.json');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw new Error('请检查 postgres.json 的属主和私有权限。');
  const result = settings.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!result.success) throw new Error('PostgreSQL 配置无效。');
  return result.data;
}

export async function memoryDatabase() {
  const { PGlite } = await import('@electric-sql/pglite');
  return new PGlite();
}
export async function connectDatabase(root) {
  const { Pool } = await import('pg');
  const { ssl, host, port, user, password, database } = config(root);
  const pool = new Pool({
    host,
    port,
    user,
    password,
    database,
    ssl: ssl ? { rejectUnauthorized: true } : false,
    max: 6,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
    application_name: 'cctun-admin',
  });
  pool.on('error', () => console.error('PostgreSQL 连接中断。'));
  return {
    query: (...args) => pool.query(...args),
    close: () => pool.end(),
    transaction: (fn) => transaction(pool, fn),
  };
}
// 事务期间连接被数据库重启或网络中断时，pg 会在已借出的 client 上触发 'error'。
// 没有监听器时这是未捕获异常，会让整个后台进程退出；这里吞下事件并在归还时销毁该连接。
export async function transaction(pool, fn) {
  const client = await pool.connect();
  let broken;
  const onError = (error) => {
    broken ??= error;
    console.error('PostgreSQL 事务连接中断。');
  };
  client.on('error', onError);
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((rollback) => {
      broken ??= rollback;
    });
    throw error;
  } finally {
    client.off('error', onError);
    client.release(broken ?? undefined);
  }
}

export async function schema(db, domain) {
  await db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(17890, 1)');
    await tx.query(`CREATE TABLE IF NOT EXISTS cctun_console (
      singleton BOOLEAN PRIMARY KEY CHECK(singleton), domain TEXT NOT NULL, migrated BOOLEAN NOT NULL DEFAULT false)`);
    await tx.query(
      'INSERT INTO cctun_console(singleton,domain) VALUES(true,$1) ON CONFLICT DO NOTHING',
      [domain],
    );
    const { rows } = await tx.query('SELECT domain FROM cctun_console');
    if (rows[0].domain !== domain) throw new Error('该数据库已绑定其他团队域名。');
    await tx.query(`CREATE TABLE IF NOT EXISTS cctun_accounts (
      name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('employee','admin','auditor')),
      workspace TEXT UNIQUE, salt TEXT, hash BYTEA, invite TEXT, expires BIGINT,
      disabled INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0,
      CHECK(workspace IS NULL OR role='employee'))`);
    await tx.query('ALTER TABLE cctun_accounts DROP CONSTRAINT IF EXISTS cctun_accounts_check');
    await tx.query(`CREATE TABLE IF NOT EXISTS cctun_grants (
      workspace TEXT PRIMARY KEY, name TEXT NOT NULL REFERENCES cctun_accounts(name))`);
    await tx.query(
      `INSERT INTO cctun_grants(workspace,name) SELECT workspace,name FROM cctun_accounts WHERE workspace IS NOT NULL AND role='employee' ON CONFLICT DO NOTHING`,
    );
    await tx.query('UPDATE cctun_accounts SET workspace=NULL WHERE workspace IS NOT NULL');
    await tx.query(`CREATE TABLE IF NOT EXISTS cctun_budgets (
      id TEXT PRIMARY KEY, cents INTEGER, revision INTEGER NOT NULL)`);
    await tx.query(`CREATE TABLE IF NOT EXISTS cctun_audit (
      seq BIGSERIAL PRIMARY KEY, time TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL,
      action TEXT NOT NULL, id TEXT NOT NULL, status TEXT NOT NULL)`);
  });
}
export async function checkLegacy(db, file) {
  if (
    existsSync(file + '.console.sqlite') &&
    !(await db.query('SELECT migrated FROM cctun_console')).rows[0]?.migrated
  )
    throw new Error('检测到旧后台数据库，请先备份并使用 --migrate-sqlite 迁移。');
}
