import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../../src/app.js';
import { DiagnosticsClient } from '../../src/iiq/diagnostics-client.js';
import { BasicAuth } from '../../src/iiq/iiq-auth.js';
import { IiqClient } from '../../src/iiq/iiq-client.js';
import { createLogger } from '../../src/logger.js';
import { startFakeIiq, type FakeIiq } from '../fake-iiq.js';

let iiq: FakeIiq;
let http: Server;
let client: Client;

const failure = (id: string, error: string) => ({
  id,
  status: 'Failed',
  application: 'SampleApp',
  identityName: 'sample.user',
  retry: { scheduled: false, count: 0, timedOut: false },
  changes: [{ name: 'password', op: 'Set', value: 'Sup3rS3cret!' }],
  errors: [error],
  request: 'Sup3rS3cret!',
});

beforeAll(async () => {
  iiq = await startFakeIiq();
  const { app } = createApp({
    iiq: new IiqClient(iiq.url, new BasicAuth('scim', 'x'), 2000),
    diagnostics: new DiagnosticsClient(iiq.url, new BasicAuth('diag', 'y'), 2000),
    log: createLogger('error', () => {}),
  });
  await new Promise<void>((r) => (http = app.listen(0, '127.0.0.1', () => r())));
  client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`)));
});
afterAll(async () => {
  await client.close();
  http.closeAllConnections();
  http.close();
  await iiq.close();
});
beforeEach(() => void (iiq.scim.length = 0));

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { text: string }[])[0]!.text;
  return { isError: r.isError === true, text };
};

test('adds the two diagnostics tools', async () => {
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(6);
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
});
test('groups failures by cause and uses the diagnostics account', async () => {
  iiq.respond = () => ({ status: 200, body: { total: 3, items: [failure('1', 'timeout'), failure('2', '400'), failure('3', '400')] } });
  const r = JSON.parse((await call('diagnose_provisioning_failures', {})).text);
  expect(r.causes).toEqual([
    { application: 'SampleApp', error: '400', count: 2 },
    { application: 'SampleApp', error: 'timeout', count: 1 },
  ]);
  const sent = iiq.scim[0]!;
  expect(sent.path).toBe('/plugin/rest/agent-diagnostics/provisioning-transactions');
  expect(sent.query.get('status')).toBe('Failed');
  expect(sent.authorization).toBe(`Basic ${Buffer.from('diag:y').toString('base64')}`);
});
test('drops attribute values even if the plugin sent them', async () => {
  iiq.respond = () => ({ status: 200, body: { total: 1, items: [failure('1', '400')] } });
  const { text } = await call('diagnose_provisioning_failures', {});
  expect(text).toContain('"name":"password"');
  expect(text).not.toContain('Sup3rS3cret');
});
test('inspects a task and reports an unknown one as not found', async () => {
  iiq.respond = () => ({ status: 200, body: { id: 'a1', name: 'Agg', status: 'Error', errors: ['boom'], stackTrace: null } });
  expect(JSON.parse((await call('inspect_task_error', { taskResultId: 'a1' })).text)).toMatchObject({ found: true, task: { errors: ['boom'] } });
  iiq.respond = () => ({ status: 404, body: { error: 'Task result not found' } });
  expect(JSON.parse((await call('inspect_task_error', { taskResultId: 'a2' })).text)).toEqual({ found: false });
});
test('says when the plugin is missing', async () => {
  iiq.respond = () => ({ status: 404, html: true });
  for (const [name, args] of [['diagnose_provisioning_failures', {}], ['inspect_task_error', { taskResultId: 'a1' }]] as const) {
    const r = await call(name, args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('not installed');
  }
});
test.each([
  ['diagnose_provisioning_failures', { status: 'Broken' }],
  ['diagnose_provisioning_failures', { limit: 51 }],
  ['inspect_task_error', { taskResultId: '../x' }],
])('%s rejects %j before contacting IIQ', async (name, args) => {
  expect(await call(name, args).then((r) => r.isError, () => true)).toBe(true);
  expect(iiq.scim).toHaveLength(0);
});
