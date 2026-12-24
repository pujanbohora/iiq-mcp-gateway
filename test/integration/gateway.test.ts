import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createUnguardedApp } from '../../src/app.js';
import { OAuthClientCredentials } from '../../src/iiq/iiq-auth.js';
import { IiqClient } from '../../src/iiq/iiq-client.js';
import { createLogger } from '../../src/logger.js';
import { listOf, rawUser, startFakeIiq, type FakeIiq } from '../fake-iiq.js';

let iiq: FakeIiq;
let http: Server;
let port: number;
let client: Client;
const logs: string[] = [];

beforeAll(async () => {
  iiq = await startFakeIiq();
  const port0 = new IiqClient(iiq.url, new OAuthClientCredentials(iiq.url, 'id', 'super-secret', 2000), 2000);
  const refuse = () => Promise.reject(new Error('not used'));
  const app = createUnguardedApp({ iiq: port0, diagnostics: { findTransactions: refuse, getTaskError: refuse }, log: createLogger('debug', (l) => logs.push(l)) });
  await new Promise<void>((r) => (http = app.listen(0, '127.0.0.1', () => r())));
  port = (http.address() as AddressInfo).port;
  client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
});
afterAll(async () => {
  await client.close();
  http.closeAllConnections();
  http.close();
  await iiq.close();
});
beforeEach(() => {
  iiq.respond = () => listOf(rawUser);
  iiq.scim.length = 0;
});

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  const first = (r.content as { type: string; text: string }[])[0]!;
  return { isError: r.isError === true, text: first.text, json: () => JSON.parse(first.text) };
};

test('offers exactly the six read-only tools', async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([
    'diagnose_provisioning_failures',
    'get_identity_cube',
    'get_task_results',
    'inspect_task_error',
    'list_roles',
    'search_entitlements',
  ]);
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
});
test('returns a projected identity', async () => {
  expect((await call('get_identity_cube', { userName: 'John Doe' })).json()).toMatchObject({ found: true, identity: { department: 'Engineering' } });
});
test.each([
  ['get_identity_cube', {}],
  ['get_identity_cube', { userName: 'a', id: 'b' }],
  ['get_identity_cube', { id: '../Applications' }],
  ['search_entitlements', { limit: 5000 }],
  ['get_task_results', { status: 'Failed' }],
  ['get_task_results', { since: 'yesterday' }],
])('%s rejects %j before contacting IIQ', async (name, args) => {
  const failed = await call(name, args).then((r) => r.isError, () => true);
  expect(failed).toBe(true);
  expect(iiq.scim).toHaveLength(0);
});
test('IIQ failures are reported without IIQ output', async () => {
  iiq.respond = () => ({ status: 500, body: { detail: 'java.lang.SecretStackTrace' } });
  const r = await call('list_roles', {});
  expect(r.isError).toBe(true);
  expect(r.text).not.toContain('SecretStackTrace');
});
test('paging points to the next page', async () => {
  iiq.respond = () => ({ status: 200, body: { totalResults: 3, startIndex: 1, Resources: [{ id: '1' }, { id: '2' }] } });
  expect((await call('search_entitlements', { limit: 2 })).json()).toMatchObject({ total: 3, returned: 2, nextStartIndex: 3 });
});
test.each([
  ['Host', { host: 'evil.example.com' }],
  ['Origin', { origin: 'http://evil.example.com' }],
])('rejects a foreign %s header', async (_n, headers) => {
  const status = await new Promise((resolve, reject) => {
    const r = request({ port, host: '127.0.0.1', path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    r.on('error', reject).end('{}');
  });
  expect(status).toBe(403);
});
test('logs hold no secrets, tokens or arguments', () => {
  const all = logs.join('\n');
  expect(all).toContain('get_identity_cube');
  expect(all).not.toMatch(/super-secret|Bearer|John Doe/);
});
