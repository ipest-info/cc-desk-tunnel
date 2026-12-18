import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { checkLegacy, connectDatabase, memoryDatabase, schema } from './postgres.mjs';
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
  z.strictObject({
    kind: z.literal('invite'),
    name,
    role: z.literal('employee'),
    workspace: name.optional(),
    workspaces: z.array(name).max(500).optional(),
  }),
  z.strictObject({ kind: z.literal('grant'), name, workspaces: z.array(name).max(500) }),
  z.strictObject({ kind: z.enum(['disable', 'restore', 'reissue']), name }),
]);
const fail = (code) => {
  throw new TeamError(code);
};
const anonymous = { name: '—', role: 'anonymous' };

export async function createAccess(team, now = Date.now, supplied) {
  const db = supplied ?? (team.demo ? await memoryDatabase() : await connectDatabase(team.root));
  try {
    await schema(db, team.list().domain);
    if (!team.demo) await checkLegacy(db, team.file);
    return await openAccess(team, now, db, supplied ? async () => {} : () => db.close());
  } catch (error) {
    if (!supplied) await db.close();
    throw error;
  }
}
async function openAccess(team, now, db, close) {
  const get = async (user, tx = db) =>
    (await tx.query('SELECT * FROM cctun_accounts WHERE name=$1', [user])).rows[0];
  const empty = async (tx = db) =>
    !(await tx.query('SELECT 1 FROM cctun_accounts LIMIT 1')).rows.length;
  const sessions = new Map();
  const bootstrap = secret();
  const setupUntil = now() + hour / 4;
  const transaction = (fn) =>
    db.transaction(async (tx) => {
      // Serialize bootstrap, invitation and budget checks across console processes.
      await tx.query('SELECT pg_advisory_xact_lock(17890, 1)');
      return fn(tx);
    });
  async function record(actor, action, id, status, tx = db) {
    const result = await tx.query(
      'INSERT INTO cctun_audit(time,actor,role,action,id,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING seq',
      [new Date(now()).toISOString(), actor.name, actor.role, action, id, status],
    );
    return result.rows[0].seq;
  }
  async function begin(actor, action, id) {
    const seq = await record(actor, action, id, 'unconfirmed');
    return (status) => db.query('UPDATE cctun_audit SET status=$1 WHERE seq=$2', [status, seq]);
  }
  async function events() {
    return (
      await db.query(
        'SELECT time,actor,role,action,id,status FROM cctun_audit ORDER BY seq DESC LIMIT 100',
      )
    ).rows;
  }
  async function budgets() {
    return new Map(
      (await db.query('SELECT id,cents,revision FROM cctun_budgets')).rows.map(
        ({ id, ...budget }) => [id, budget],
      ),
    );
  }
  async function budget(id, tx = db) {
    return (
      (await tx.query('SELECT cents,revision FROM cctun_budgets WHERE id=$1', [id])).rows[0] ?? {
        cents: null,
        revision: 0,
      }
    );
  }
  async function setBudget(actor, input, version) {
    if (actor.role !== 'admin') fail('invalid');
    const parsed = budgetChange.safeParse(input);
    if (!parsed.success) fail('invalid');
    const { id, cents, revision } = parsed.data;
    return transaction(async (tx) => {
      const current = team.list();
      if (version !== current.version || (await budget(id, tx)).revision !== revision)
        fail('stale');
      if (!current.rows.some((row) => row.id === id && row.mode === 'api-key')) fail('invalid');
      await tx.query(
        `INSERT INTO cctun_budgets(id,cents,revision) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET cents=excluded.cents,revision=excluded.revision`,
        [id, cents, revision + 1],
      );
      await record(actor, cents === null ? 'clearBudget' : 'budget', id, 'saved', tx);
      return budget(id, tx);
    });
  }
  // Clear any stale bindings on creation too, including after an interrupted deletion.
  function clearWorkspace(id) {
    return transaction(async (tx) => {
      await tx.query(
        'UPDATE cctun_accounts SET generation=generation+1 WHERE name IN (SELECT name FROM cctun_grants WHERE workspace=$1)',
        [id],
      );
      await tx.query('DELETE FROM cctun_grants WHERE workspace=$1', [id]);
      await tx.query('DELETE FROM cctun_budgets WHERE id=$1', [id]);
    });
  }
  async function grants(name, tx = db) {
    return (
      await tx.query('SELECT workspace FROM cctun_grants WHERE name=$1 ORDER BY workspace', [name])
    ).rows.map((row) => row.workspace);
  }
  async function accounts() {
    return (
      await db.query(
        `SELECT name,role,ARRAY(SELECT workspace FROM cctun_grants g WHERE g.name=a.name ORDER BY workspace) AS workspaces,CASE WHEN disabled=1 THEN 'disabled'
    WHEN hash IS NOT NULL THEN 'active' WHEN expires>$1 THEN 'invited' ELSE 'expired' END AS status
    FROM cctun_accounts a ORDER BY name`,
        [now()],
      )
    ).rows;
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
  async function identify(token) {
    const key = digest(token);
    const session = sessions.get(key);
    if (!session) return;
    // Re-read the generation so that disabling and restoring in another process also revokes access.
    const user = await get(session.name);
    if (
      !user ||
      user.disabled ||
      user.generation !== session.generation ||
      session.expires <= now()
    ) {
      sessions.delete(key);
      return;
    }
    return { name: user.name, role: user.role, workspaces: await grants(user.name) };
  }
  function logout(actor, token) {
    sessions.delete(digest(token));
    return record(actor, 'logout', actor.name, 'ok');
  }
  async function revoke(ids) {
    for (const id of ids) {
      const { version, rows } = team.list();
      if (!rows.some((row) => row.id === id)) fail('missing');
      const [state] = await team.execute(id, 'revoke', version);
      if (!['disabled', 'unprovisioned'].includes(state.status)) fail('revoke');
    }
  }
  function manage(actor, input) {
    if (actor.role !== 'admin') fail('invalid');
    const parsed = invitation.safeParse(input);
    if (!parsed.success) fail('invalid');
    const { kind, name, role, workspace } = parsed.data;
    if (actor.name === name) fail('self');
    return transaction(async (tx) => {
      const user = await get(name, tx);
      if (kind === 'invite') {
        if (user) fail('duplicate');
        await tx.query('INSERT INTO cctun_accounts(name,role) VALUES($1,$2)', [name, role]);
      } else if (!user) fail('missing');
      if (kind === 'grant' || (kind === 'invite' && role === 'employee')) {
        if (kind === 'grant' && user.role !== 'employee') fail('invalid');
        if (workspace && parsed.data.workspaces) fail('invalid');
        const ids = parsed.data.workspaces ?? (workspace ? [workspace] : []);
        const rows = team.list().rows;
        if (ids.some((id) => !rows.some((r) => r.id === id && !r.blocked))) fail('missing');
        const old = await grants(name, tx);
        await tx.query('DELETE FROM cctun_grants WHERE name=$1', [name]);
        for (const id of ids) {
          const added = await tx.query(
            'INSERT INTO cctun_grants(name,workspace) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING workspace',
            [name, id],
          );
          if (!added.rows.length) fail('duplicate');
        }
        if (kind === 'grant') {
          await revoke(old.filter((id) => !ids.includes(id)));
          await tx.query('UPDATE cctun_accounts SET generation=generation+1 WHERE name=$1', [name]);
          await record(actor, kind, `${name} · ${old.join(',')} → ${ids.join(',')}`, 'ok', tx);
          return {};
        }
      }
      let code;
      if (kind === 'disable') {
        if (user.disabled) fail('state');
        if (user.role === 'employee') await revoke(await grants(name, tx));
        await tx.query(
          'UPDATE cctun_accounts SET disabled=1,generation=generation+1,invite=NULL,expires=NULL WHERE name=$1',
          [name],
        );
      } else if (kind === 'restore' && user.disabled && user.hash) {
        await tx.query('UPDATE cctun_accounts SET disabled=0 WHERE name=$1', [name]);
      } else {
        if (kind === 'restore' ? !user.disabled : user && (user.disabled || user.hash))
          fail('state');
        code = secret();
        await tx.query('UPDATE cctun_accounts SET disabled=0,invite=$1,expires=$2 WHERE name=$3', [
          digest(code),
          now() + 24 * hour,
          name,
        ]);
      }
      await record(actor, kind, name, 'ok', tx);
      return { code };
    });
  }

  // Only failed attempts count, per account from one address, per address and per account, so a
  // stranger cannot lock everyone out by spamming the form. At most two scrypt runs at once.
  const failures = new Map();
  const window = 15 * 60000;
  const limits = { pair: 10, source: 50, account: 100 };
  const recent = (key) => {
    const entry = failures.get(key);
    return entry && entry.until > now() ? entry.count : 0;
  };
  function failed(key) {
    const count = recent(key) + 1;
    const until = count === 1 ? now() + window : failures.get(key).until;
    failures.delete(key);
    failures.set(key, { count, until });
    for (const [old, entry] of failures) {
      if (failures.size <= 10000 && entry.until > now()) break;
      failures.delete(old);
    }
    return count;
  }
  let running = 0;
  const waiting = [];
  async function slot() {
    if (running < 2) return void running++;
    if (waiting.length >= 32) fail('limited');
    await new Promise((resolve) => waiting.push(resolve));
  }
  function done() {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
  async function authenticate(action, input, code, source = '') {
    const parsed = credentials.safeParse(input);
    if (!parsed.success) fail('credentials');
    const { name, password } = parsed.data;
    const keys = {
      pair: `pair:${name}\n${source}`,
      source: 'source:' + source,
      account: 'account:' + name,
    };
    if (Object.entries(keys).some(([kind, key]) => recent(key) >= limits[kind])) fail('limited');
    const reject = async () => {
      const count = failed(keys.pair);
      failed(keys.source);
      failed(keys.account);
      // One record per burst keeps the audit log readable under a password-guessing attack.
      if (count === 1 || count === limits.pair)
        await record(anonymous, action, count === 1 ? '—' : `${name} · 暂停 15 分钟`, 'denied');
      fail('credentials');
    };
    await slot();
    try {
      const user = await get(name);
      const setup = action === 'setup';
      const login = action === 'login';
      const allowed = async (tx = db) => {
        if (setup)
          return !team.demo && (await empty(tx)) && now() < setupUntil && code === bootstrap;
        const current = await get(name, tx);
        if (!current || current.disabled || current.generation !== user?.generation) return false;
        return login
          ? !!current.hash && current.salt === user.salt
          : current.invite === digest(code) && current.expires > now();
      };
      if (!login && !(await allowed())) return reject();
      const salt = login && user?.salt ? user.salt : secret();
      const hash = await passwordHash(password, salt);
      const account = await transaction(async (tx) => {
        if (!(await allowed(tx)) || (login && !timingSafeEqual(hash, user.hash))) return;
        if (setup)
          await tx.query("INSERT INTO cctun_accounts(name,role) VALUES($1,'admin')", [name]);
        if (!login)
          await tx.query(
            'UPDATE cctun_accounts SET hash=$1,salt=$2,invite=NULL,expires=NULL WHERE name=$3',
            [hash, salt, name],
          );
        const actor = await get(name, tx);
        await record(actor, action, name, 'ok', tx);
        return actor;
      });
      if (!account) return reject();
      failures.delete(keys.pair);
      return issue(account);
    } finally {
      done();
    }
  }
  let fragment = (await empty()) ? `setup=${bootstrap}` : '';
  if (team.demo) {
    await db.query("INSERT INTO cctun_accounts(name,role,hash) VALUES('demo-admin','admin',$1)", [
      randomBytes(64),
    ]);
    for (const row of team.list().rows)
      if (row.mode === 'api-key')
        await db.query('INSERT INTO cctun_budgets VALUES($1,10000,1)', [row.id]);
    fragment = issue(await get('demo-admin'));
  }
  return {
    fragment,
    identify,
    logout,
    authenticate,
    manage,
    accounts,
    budgets,
    budget,
    setBudget,
    clearWorkspace,
    record,
    begin,
    events,
    close,
  };
}
