import { operate, connectionToken, plan } from './runtime.mjs';
import { readFileSync } from 'node:fs';

if (process.argv[2] !== 'check') {
  const root = '/srv/cctun-workspaces';
  const { row, action, auth } = JSON.parse(readFileSync(0, 'utf8'));
  const { host, proxy, proxyAuth, browserProxy, blocked, ...employee } = row;
  const allowLegacy = ['stop', 'status', 'revoke', 'remove'].includes(action);
  const [validated] = plan(
    {
      domain: employee.httpsPort ? host.split(':')[0] : host.slice(employee.id.length + 1),
      employees: [employee],
      networks: {
        [employee.network]: { proxy, proxyAuth, ...(browserProxy ? { browserProxy } : {}) },
      },
    },
    { legacy: allowLegacy },
  );
  if (validated.host !== host || !employee.server || (blocked && !allowLegacy))
    throw new Error('Invalid environment');
  const [result] = await operate(
    root,
    [validated],
    action === 'credentials' ? 'status' : action,
    undefined,
    1000,
    () => auth,
  );
  if (action === 'credentials') {
    if (result.status !== 'healthy' || result.changed) throw new Error('Environment unavailable');
    process.stdout.write(JSON.stringify({ token: connectionToken(root, employee.id) }));
  } else process.stdout.write(JSON.stringify(result));
}
