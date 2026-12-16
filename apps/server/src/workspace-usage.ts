import { randomBytes } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

// Count only inserts that passed UsageLog's request-id deduplication. The monthly
// totals survive pruning of the more detailed rows. The trigger is connection-local.
export function workspaceUsage(db: DatabaseSync, directory: string, id: string, clock = Date.now) {
  const month = () => new Date(clock()).toISOString().slice(0, 7);
  const target = join(directory, 'workspace-usage.json');
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_months (
    month TEXT PRIMARY KEY, requests INTEGER NOT NULL, tokens INTEGER NOT NULL,
    priced INTEGER NOT NULL, cost REAL NOT NULL);
    CREATE TEMP TRIGGER IF NOT EXISTS count_workspace_request AFTER INSERT ON api_requests
    WHEN strftime('%Y-%m', NEW.at / 1000, 'unixepoch') IS NOT NULL
    BEGIN
      INSERT INTO workspace_months VALUES(strftime('%Y-%m', NEW.at / 1000, 'unixepoch'), 1,
        NEW.input_tokens + NEW.output_tokens + NEW.cache_read_tokens + NEW.cache_creation_tokens,
        NEW.cost_usd > 0, NEW.cost_usd)
      ON CONFLICT(month) DO UPDATE SET requests=requests+1, tokens=tokens+excluded.tokens,
        priced=priced+excluded.priced, cost=cost+excluded.cost;
    END;`);
  const start = Date.parse(month() + '-01T00:00:00Z');
  // Older servers have no rollup. Backfill from the available records only once.
  db.prepare(
    `INSERT OR IGNORE INTO workspace_months
    SELECT ?, count(*), coalesce(sum(input_tokens+output_tokens+cache_read_tokens+cache_creation_tokens),0),
      count(*) FILTER (WHERE cost_usd>0), coalesce(sum(cost_usd),0)
    FROM api_requests WHERE at>=? AND at<=?`,
  ).run(month(), start, clock());
  const summary = db.prepare(
    'SELECT requests,tokens,priced,cost FROM workspace_months WHERE month=?',
  );
  function publish() {
    const temp = target + '.' + randomBytes(10).toString('hex');
    try {
      const at = clock();
      const key = new Date(at).toISOString().slice(0, 7);
      const totals = summary.get(key) ?? { requests: 0, tokens: 0, priced: 0, cost: 0 };
      const raw = JSON.stringify({ id, at, month: key, ...totals });
      writeFileSync(temp, raw, { mode: 0o600, flag: 'wx' });
      renameSync(temp, target);
    } catch {
      // A missing or stale snapshot is reported by the console. Keep serving the workspace.
      try {
        rmSync(temp, { force: true });
      } catch {
        /* best effort */
      }
    }
  }
  publish();
  const timer = setInterval(publish, 60000);
  timer.unref();
  return {
    publish,
    close() {
      clearInterval(timer);
      publish();
    },
  };
}
