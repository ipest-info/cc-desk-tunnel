import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { closeSync, lstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { z } from 'zod';
import { workspaceIdSchema as name } from '../../packages/protocol/src/workspace.ts';
import { TeamError } from './team.mjs';

const hour = 3600000;
const secret = () => randomBytes(32).toString('hex');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const derive = promisify(scrypt);
const passwordHash = (password, salt) =>
  derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const credentials = z.strictObject({ name, password: z.string().min(12).max(256) });
const budgetChange = z.strictObject({
  id: name,
  cents: z.int().min(1).max(100000000).nullable(),
  revision: z.int().nonnegative(),
});
const invitation = z.union([
  z.strictObject({ kind: z.literal('invite'), name, role: z.enum(['admin', 'auditor']) }),
  z.strictObject({ kind: z.literal('invite'), name, role: z.literal('employee'), workspace: name }),
  z.strictObject({ kind: z.enum(['disable', 'restore', 'reissue']), name }),
]);
const fail = (code) => {
  throw new TeamError(code);
};
const anonymous = { name: '—', role: 'anonymous' };

function database(team) {
  const path = team.demo ? ':memory:' : team.file + '.console.sqlite';
  if (!team.demo) {
    try {
      closeSync(openSync(path, 'wx', 0o600));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || (process.platform !== 'win32' && stat.mode & 0o077))
      fail('file');
  }
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS accounts (
      name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('employee','admin','auditor')),
      workspace TEXT UNIQUE, salt TEXT, hash BLOB, invite TEXT, expires INTEGER,
      disabled INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0,
      CHECK((role='employee') = (workspace IS NOT NULL))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS budgets (
      id TEXT PRIMARY KEY, cents INTEGER, revision INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY, time TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL,
      action TEXT NOT NULL, id TEXT NOT NULL, status TEXT NOT NULL
    ) STRICT;`);
  return db;
}

export function createAccess(team, now = Date.now) {
  const db = database(team);
  const get = (user) => db.prepare('SELECT * FROM accounts WHERE name=?').get(user);
  const empty = () => !db.prepare('SELECT 1 FROM accounts LIMIT 1').get();
  const sessions = new Map();
  const bootstrap = secret();
  const setupUntil = now() + hour / 4;
  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  function record(actor, action, id, status) {
    // Only pass validated identifiers and fixed result categories here, never request bodies.
    return db
      .prepare('INSERT INTO audit(time,actor,role,action,id,status) VALUES(?,?,?,?,?,?)')
      .run(new Date(now()).toISOString(), actor.name, actor.role, action, id, status)
      .lastInsertRowid;
  }
  // Filesystem and Docker actions cannot share the SQLite transaction. Leave an
  // unconfirmed record if the process stops before a result can be persisted.
  function begin(actor, action, id) {
    const seq = record(actor, action, id, 'unconfirmed');
    return (status) => db.prepare('UPDATE audit SET status=? WHERE seq=?').run(status, seq);
  }
  function events() {
    return db
      .prepare('SELECT time,actor,role,action,id,status FROM audit ORDER BY seq DESC LIMIT 100')
      .all();
  }
  function budget(id) {
    return (
      db.prepare('SELECT cents,revision FROM budgets WHERE id=?').get(id) ?? {
        cents: null,
        revision: 0,
      }
    );
  }
  function setBudget(actor, input, version) {
    if (actor.role !== 'admin') fail('invalid');
    const parsed = budgetChange.safeParse(input);
    if (!parsed.success) fail('invalid');
    const { id, cents, revision } = parsed.data;
    return transaction(() => {
      const current = team.list();
      if (version !== current.version || budget(id).revision !== revision) fail('stale');
      if (!current.rows.some((row) => row.id === id && row.mode === 'api-key')) fail('invalid');
      db.prepare(
        `INSERT INTO budgets VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET cents=excluded.cents,revision=excluded.revision`,
      ).run(id, cents, revision + 1);
      record(actor, cents === null ? 'clearBudget' : 'budget', id, 'saved');
      return budget(id);
    });
  }
  function accounts() {
    return db
      .prepare(
        `SELECT name,role,workspace,CASE WHEN disabled THEN 'disabled'
      WHEN hash IS NOT NULL THEN 'active' WHEN expires>? THEN 'invited' ELSE 'expired' END AS status
      FROM accounts ORDER BY name`,
      )
      .all(now());
  }
  function issue(user) {
    const token = secret();
    for (const [key, item] of sessions) if (item.expires <= now()) sessions.delete(key);
    sessions.set(digest(token), {
      name: user.name,
      generation: user.generation,
      expires: now() + 8 * hour,
    });
    return token;
  }
  function identify(token) {
    const key = digest(token);
    const session = sessions.get(key);
    if (!session) return;
    // Re-read the generation so that disabling and restoring in another process also revokes access.
    const user = get(session.name);
    if (
      !user ||
      user.disabled ||
      user.generation !== session.generation ||
      session.expires <= now()
    ) {
      sessions.delete(key);
      return;
    }
    return { name: user.name, role: user.role, workspace: user.workspace };
  }
  function logout(actor, token) {
    sessions.delete(digest(token));
    record(actor, 'logout', actor.name, 'ok');
  }
  function manage(actor, input) {
    const parsed = invitation.safeParse(input);
    if (!parsed.success) fail('invalid');
    const { kind, name, role, workspace } = parsed.data;
    if (actor.name === name) fail('self');
    return transaction(() => {
      const user = get(name);
      if (kind === 'invite') {
        if (
          user ||
          (workspace && db.prepare('SELECT 1 FROM accounts WHERE workspace=?').get(workspace))
        )
          fail('duplicate');
        if (workspace && !team.list().rows.some((row) => row.id === workspace)) fail('missing');
        db.prepare('INSERT INTO accounts(name,role,workspace) VALUES(?,?,?)').run(
          name,
          role,
          workspace ?? null,
        );
      } else if (!user) fail('missing');
      let code;
      if (kind === 'disable') {
        if (user.disabled) fail('state');
        db.prepare(
          'UPDATE accounts SET disabled=1, generation=generation+1, invite=NULL, expires=NULL WHERE name=?',
        ).run(name);
      } else if (kind === 'restore' && user.disabled && user.hash) {
        db.prepare('UPDATE accounts SET disabled=0 WHERE name=?').run(name);
      } else {
        if (kind === 'restore' ? !user.disabled : user && (user.disabled || user.hash))
          fail('state');
        code = secret();
        db.prepare('UPDATE accounts SET disabled=0,invite=?,expires=? WHERE name=?').run(
          digest(code),
          now() + 24 * hour,
          name,
        );
      }
      record(actor, kind, name, 'ok');
      return { code };
    });
  }

  let windowStart = now(),
    attempts = 0,
    running = 0;
  async function authenticate(action, input, code) {
    const parsed = credentials.safeParse(input);
    if (!parsed.success) fail('credentials');
    if (now() - windowStart >= 60000) {
      windowStart = now();
      attempts = 0;
    }
    if (running >= 2 || attempts++ >= 30) fail('limited');
    const { name, password } = parsed.data;
    const reject = () => {
      record(anonymous, action, '—', 'denied');
      fail('credentials');
    };
    const user = get(name);
    const setup = action === 'setup';
    const login = action === 'login';
    const allowed = () => {
      if (setup) return !team.demo && empty() && now() < setupUntil && code === bootstrap;
      const current = get(name);
      if (!current || current.disabled || current.generation !== user?.generation) return false;
      return login
        ? !!current.hash && current.salt === user.salt
        : current.invite === digest(code) && current.expires > now();
    };
    if (!login && !allowed()) reject();
    const salt = login && user?.salt ? user.salt : secret();
    running++;
    let hash;
    try {
      hash = await passwordHash(password, salt);
    } finally {
      running--;
    }
    const account = transaction(() => {
      if (!allowed() || (login && !timingSafeEqual(hash, user.hash))) return;
      if (setup) db.prepare("INSERT INTO accounts(name,role) VALUES(?,'admin')").run(name);
      if (!login)
        db.prepare('UPDATE accounts SET hash=?,salt=?,invite=NULL,expires=NULL WHERE name=?').run(
          hash,
          salt,
          name,
        );
      const actor = get(name);
      record(actor, action, name, 'ok');
      return actor;
    });
    if (!account) reject();
    return issue(account);
  }
  let fragment = empty() ? `setup=${bootstrap}` : '';
  if (team.demo) {
    db.exec("INSERT INTO accounts(name,role,hash) VALUES('demo-admin','admin',randomblob(64))");
    for (const row of team.list().rows)
      if (row.mode === 'api-key') db.prepare('INSERT INTO budgets VALUES(?,10000,1)').run(row.id);
    fragment = issue(get('demo-admin'));
  }
  return {
    fragment,
    identify,
    logout,
    authenticate,
    manage,
    accounts,
    budget,
    setBudget,
    record,
    begin,
    events,
    close: () => db.close(),
  };
}
