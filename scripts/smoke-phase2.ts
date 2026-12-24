/**
 * Live check of the diagnostics plugin and its two MCP tools. Read-only.
 * Needs the plugin installed and IIQ_DIAG_USER / IIQ_DIAG_PASSWORD in .env.broker.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createUnguardedApp } from '../src/app.js';
import { loadBrokerConfig } from '../src/config.js';
import { DiagnosticsClient } from '../src/iiq/diagnostics-client.js';
import { BasicAuth, createAuth } from '../src/iiq/iiq-auth.js';
import { IiqClient } from '../src/iiq/iiq-client.js';
import { PLUGIN_BASE_PATH, SCIM } from '../src/iiq/version-profile.js';
import { createLogger } from '../src/logger.js';

const config = loadBrokerConfig(process.env);
if (!config.IIQ_DIAG_USER) {
  console.error('IIQ_DIAG_USER is not set. Install the plugin, then run scripts/setup-iiq.sh --diagnostics.');
  process.exit(1);
}
const diagAuth = new BasicAuth(config.IIQ_DIAG_USER, config.IIQ_DIAG_PASSWORD!);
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
const status = async (path: string, authorization?: string) => {
  const res = await fetch(config.IIQ_BASE_URL + path, {
    headers: { accept: 'application/json', ...(authorization ? { authorization } : {}) },
    redirect: 'manual',
  });
  await res.body?.cancel();
  return res.status;
};

const app = createUnguardedApp({
  iiq: new IiqClient(config.IIQ_BASE_URL, createAuth(config), config.IIQ_TIMEOUT_MS),
  diagnostics: new DiagnosticsClient(config.IIQ_BASE_URL, diagAuth, config.IIQ_TIMEOUT_MS),
  log: createLogger('error'),
});
const http = await new Promise<Server>((r) => {
  const s = app.listen(0, '127.0.0.1', () => r(s));
});
const client = new Client({ name: 'smoke', version: '2' });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`)));
const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { text: string }[])[0]!.text;
  must(!r.isError, text);
  return JSON.parse(text);
};

const endpoints = [`${PLUGIN_BASE_PATH}/provisioning-transactions`, `${PLUGIN_BASE_PATH}/task-errors/none`];
await check('no login is refused', async () => {
  const got = await Promise.all(endpoints.map((e) => status(e)));
  must(got.every((s) => s === 401), `got ${got}`);
  return got.join(', ');
});
await check('the diagnostics account is accepted', async () => {
  const got = [await status(endpoints[0]!, await diagAuth.header()), await status(endpoints[1]!, await diagAuth.header())];
  must(got.join() === '200,404', `got ${got}`);
  return 'list 200, unknown task 404';
});
await check('the SCIM account cannot read diagnostics', async () => {
  must(config.IIQ_BASIC_USER && config.IIQ_BASIC_PASSWORD, 'needs IIQ_BASIC_USER and IIQ_BASIC_PASSWORD in .env.broker');
  const header = await new BasicAuth(config.IIQ_BASIC_USER!, config.IIQ_BASIC_PASSWORD!).header();
  must((await status(`${SCIM.basePath}/Users?count=1`, header)) === 200, 'the SCIM login itself failed, so this would prove nothing');
  const got = [await status(endpoints[0]!, header), await status(endpoints[1]!, header)];
  must(got.every((s) => s === 401 || s === 403), `got ${got}`);
  return got.join(', ');
});
await check('the diagnostics account cannot read identities', async () => {
  const got = await status(`${SCIM.basePath}/Users?count=1`, await diagAuth.header());
  must(got === 401 || got === 403, `got ${got}`);
  return String(got);
});
await check('bad input is refused by the plugin', async () => {
  const got = await status(`${endpoints[0]}?limit=5000`, await diagAuth.header());
  must(got === 400, `got ${got}`);
  return String(got);
});
await check('diagnose_provisioning_failures', async () => {
  const all = await call('diagnose_provisioning_failures', { limit: 50 });
  if (all.total === 0) return 'no failed transactions in this IIQ, so error details are not proven';
  must(all.items.every((t: { status: string }) => t.status === 'Failed'), 'status filter was ignored');
  must(all.items.some((t: { errors: string[] }) => t.errors.length > 0), 'no error messages were found');
  const times = all.items.map((t: { created: string }) => t.created);
  must(times.join() === [...times].sort().reverse().join(), 'results are not newest first');
  const one = all.items[0];
  if (one.identityName) {
    const mine = await call('diagnose_provisioning_failures', { identityName: one.identityName });
    must(mine.total >= 1 && mine.items.every((t: { identityName: string }) => t.identityName === one.identityName), 'identity filter was ignored');
  }
  return `${all.total} failed; top cause: ${all.causes[0].count} x ${all.causes[0].application}: ${all.causes[0].error}`;
});
await check('other statuses', async () => {
  const counts = [];
  for (const s of ['Retry', 'Pending', 'Committed']) counts.push(`${s} ${(await call('diagnose_provisioning_failures', { status: s })).total}`);
  return counts.join(', ');
});
await check('inspect_task_error', async () => {
  const failed = await call('get_task_results', { status: 'Error', limit: 50 });
  if (failed.total === 0) return 'no failed tasks in this IIQ, so nothing to inspect';
  const { task } = await call('inspect_task_error', { taskResultId: failed.items[0].id });
  must(task?.status === 'Error' && task.errors.length > 0, 'no error was returned');
  return `${task.name}: ${task.errors[0]} (stack trace ${task.stackTrace ? 'stored' : 'not stored'})`;
});
await check('inspect_task_error with an unknown id', async () => {
  must((await call('inspect_task_error', { taskResultId: 'none' })).found === false, 'expected not found');
  return 'not found';
});

await client.close();
http.closeAllConnections();
http.close();
console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exitCode = failures ? 1 : 0;
