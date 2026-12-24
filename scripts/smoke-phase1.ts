/**
 * Live check against your IIQ. Starts the tools on a spare port without login, calls the four SCIM tools, and confirms that IIQ itself refuses writes.
 * Prints counts and names only. Set SMOKE_IDENTITY to choose the identity (default: the service account).
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createUnguardedApp } from '../src/app.js';
import { loadBrokerConfig } from '../src/config.js';
import { createAuth } from '../src/iiq/iiq-auth.js';
import { IiqClient } from '../src/iiq/iiq-client.js';
import { SCIM } from '../src/iiq/version-profile.js';
import { createLogger } from '../src/logger.js';

const config = loadBrokerConfig(process.env);
const auth = createAuth(config);
const who = process.env['SMOKE_IDENTITY'] || 'svc_mcp_gateway';
let failures = 0;

async function check(name: string, work: () => Promise<string>) {
  try {
    console.log(`PASS  ${name}: ${await work()}`);
  } catch (e) {
    failures++;
    console.log(`FAIL  ${name}: ${(e as Error).message}`);
  }
}
const must = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

const unused = () => Promise.reject(new Error('checked by smoke:2'));
const app = createUnguardedApp({
  iiq: new IiqClient(config.IIQ_BASE_URL, auth, config.IIQ_TIMEOUT_MS),
  diagnostics: { findTransactions: unused, getTaskError: unused },
  log: createLogger('error'),
});
const http = await new Promise<Server>((r) => {
  const s = app.listen(0, '127.0.0.1', () => r(s));
});
const client = new Client({ name: 'smoke', version: '1' });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`)));

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { text: string }[])[0]!.text;
  must(!r.isError, text);
  return JSON.parse(text);
};

console.log(`IIQ auth mode: ${config.IIQ_AUTH_MODE}`);
await check('tools/list', async () => `${(await client.listTools()).tools.length} tools`);
await check('get_identity_cube', async () => {
  const byName = await call('get_identity_cube', { userName: who });
  must(byName.found, `identity "${who}" not found`);
  const byId = await call('get_identity_cube', { id: byName.identity.id });
  must(byId.identity.userName === byName.identity.userName, 'lookup by id returned someone else');
  const i = byName.identity;
  return `${i.userName}, manager ${i.manager?.displayName ?? 'none'}, department ${i.department ?? 'none'}, ${i.entitlementsTotal} entitlements`;
});
await check('get_identity_cube with a quote in the name', async () => {
  must(!(await call('get_identity_cube', { userName: 'x" or userName eq "spadmin' })).found, 'filter injection worked');
  return 'treated as plain text';
});
await check('search_entitlements', async () => {
  const all = await call('search_entitlements', { limit: 2 });
  const filtered = await call('search_entitlements', { requestable: true, limit: 50 });
  must(filtered.items.every((e: { requestable: boolean }) => e.requestable), 'requestable filter was ignored');
  return `${all.total} in the catalog, ${filtered.total} requestable`;
});
await check('list_roles', async () => {
  const r = await call('list_roles', { active: true, limit: 50 });
  must(r.items.every((x: { active: boolean }) => x.active), 'active filter was ignored');
  return `${r.total} active`;
});
await check('get_task_results', async () => {
  const r = await call('get_task_results', { limit: 5 });
  const times = r.items.map((t: { completed: string }) => t.completed);
  must(times.join() === [...times].sort().reverse().join(), 'results are not newest first');
  const errors = await call('get_task_results', { status: 'Error', limit: 50 });
  must(errors.items.every((t: { completionStatus: string }) => t.completionStatus === 'Error'), 'status filter was ignored');
  return `${r.total} results, ${errors.total} with errors`;
});
await check('IIQ refuses writes from the service account', async () => {
  // Neither request could change anything even if it were allowed: one has an empty body, the other an id that does not exist.
  const headers = { authorization: await auth.header(), 'content-type': 'application/scim+json' };
  const users = `${config.IIQ_BASE_URL}${SCIM.basePath}/Users`;
  const create = await fetch(users, { method: 'POST', headers, body: '{}', redirect: 'error' });
  const remove = await fetch(`${users}/does-not-exist`, { method: 'DELETE', headers, redirect: 'error' });
  must([401, 403].includes(create.status) && [401, 403].includes(remove.status), `got ${create.status} and ${remove.status}`);
  return `create ${create.status}, delete ${remove.status}`;
});

await client.close();
http.closeAllConnections();
http.close();
if (config.IIQ_AUTH_MODE === 'basic') console.log('NOTE  This run used Basic auth. Phase 1 is complete only when it passes with IIQ_AUTH_MODE=oauth.');
console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exitCode = failures ? 1 : 0;
