import { operate, connectionToken, plan } from './runtime.mjs';
import { readFileSync } from 'node:fs';

if (process.argv[2] !== 'check') {
  const root = '/srv/ccdt-workspaces';
  const { row, action } = JSON.parse(readFileSync(0, 'utf8'));
  const { host, proxy, browserProxy, blocked, ...employee } = row;
  const [validated] = plan({
    domain: host.slice(employee.id.length + 1),
    employees: [employee],
    networks: { [employee.network]: { proxy, ...(browserProxy ? { browserProxy } : {}) } },
  });
  if (validated.host !== host || !employee.server || blocked)
    throw new Error('Invalid environment');
  const [result] = await operate(root, [validated], action === 'credentials' ? 'status' : action);
  if (action === 'credentials') {
    if (result.status !== 'healthy' || result.changed) throw new Error('Environment unavailable');
    process.stdout.write(JSON.stringify({ token: connectionToken(root, employee.id) }));
  } else process.stdout.write(JSON.stringify(result));
}
