import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { plan, preview, operate, lockManifest } from './runtime.mjs';
import { startAdmin } from './admin.mjs';
import { serverRegistry } from './servers.mjs';
import { createTeam } from './team.mjs';

export { plan, preview, operate, compose, provision } from './runtime.mjs';

if (import.meta.main) {
  try {
    const [action, file, id, ...extra] = process.argv.slice(2);
    if (!file || extra.length)
      throw new Error(
        'Usage: npm run workspaces -- plan|preview|demo|admin|apply|status|stop|enable|sync|check manifest.json [employee-id]',
      );
    if (
      ![
        'plan',
        'preview',
        'demo',
        'admin',
        'apply',
        'status',
        'stop',
        'enable',
        'sync',
        'check',
      ].includes(action)
    )
      throw new Error('Unknown operation');
    const readRows = () =>
      plan(JSON.parse(readFileSync(file, 'utf8')), {
        legacy: ['admin', 'status', 'stop'].includes(action),
      }).filter((row) => !id || row.id === id);
    const rows = readRows();
    if (!rows.length && (id || !['admin', 'plan', 'preview', 'demo'].includes(action)))
      throw new Error('Unknown employee');
    const root = process.env.CCTUN_WORKSPACE_ROOT ?? '/srv/cctun-workspaces';
    if (
      !['plan', 'preview', 'demo'].includes(action) &&
      (process.platform !== 'linux' || ![0, 1000].includes(process.getuid()))
    )
      throw new Error('Deploy on Linux as root or uid 1000');
    if (action === 'plan') console.table(preview(rows));
    else if (['preview', 'demo', 'admin'].includes(action)) {
      if (action !== 'preview' && id) throw new Error('Open the complete manifest to edit a team');
      const team =
        action === 'preview' ? null : createTeam({ file, root, demo: action === 'demo' });
      const { url } = await startAdmin(preview(rows), team?.execute, team);
      console.log(`Open privately on the local machine: ${url}`);
    } else {
      if (['stop', 'enable', 'sync'].includes(action) && !id)
        throw new Error('Supply one employee id');
      const release = ['apply', 'enable', 'sync', 'stop'].includes(action)
        ? lockManifest(file)
        : undefined;
      let results;
      try {
        if (release && !isDeepStrictEqual(readRows(), rows))
          throw new Error('Manifest changed, retry');
        const servers = serverRegistry(root);
        results = [];
        for (const row of rows)
          results.push(
            row.server
              ? { id: row.id, ...(await servers.run(row, action)) }
              : (await operate(root, [row], action))[0],
          );
      } finally {
        release?.();
      }
      console.log(JSON.stringify(results, null, 2));
      if (results.some((row) => ['failed', 'stop-pending'].includes(row.status)))
        process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message);
    process.exitCode = 1;
  }
}
