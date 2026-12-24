import { afterEach, beforeEach, expect, test } from 'vitest';
import { BasicAuth, OAuthClientCredentials } from '../../src/iiq/iiq-auth.js';
import { IiqClient } from '../../src/iiq/iiq-client.js';
import { listOf, rawUser, startFakeIiq, type FakeIiq } from '../fake-iiq.js';

let iiq: FakeIiq;
let clock: number;
beforeEach(async () => {
  iiq = await startFakeIiq();
  clock = 0;
});
afterEach(() => iiq.close());
const client = (timeout = 2000) => new IiqClient(iiq.url, new OAuthClientCredentials(iiq.url, 'id', 'secret', timeout, () => clock), timeout);

test('one token serves concurrent and later calls', async () => {
  const c = client();
  await Promise.all([c.getIdentity({ id: 'a' }), c.getIdentity({ id: 'b' }), c.getIdentity({ id: 'c' })]);
  await c.getIdentity({ id: 'd' });
  expect(iiq.tokenRequests).toBe(1);
  expect(iiq.scim.every((r) => r.authorization === 'Bearer t1')).toBe(true);
});
test('renews the token a minute before it expires', async () => {
  const c = client();
  await c.getIdentity({ id: 'a' });
  clock = 1139_000;
  await c.getIdentity({ id: 'a' });
  expect(iiq.tokenRequests).toBe(1);
  clock = 1141_000;
  await c.getIdentity({ id: 'a' });
  expect(iiq.tokenRequests).toBe(2);
});
test('a rejected token is replaced once and the call succeeds', async () => {
  iiq.respond = (_p, _q, req) => (req.headers.authorization === 'Bearer t1' ? { status: 401 } : { status: 200, body: rawUser });
  expect((await client().getIdentity({ id: 'a' }))?.userName).toBe('John Doe');
  expect(iiq.tokenRequests).toBe(2);
});
test('a permanent 401 stops after one retry', async () => {
  iiq.respond = () => ({ status: 401 });
  await expect(client().getIdentity({ id: 'a' })).rejects.toMatchObject({ code: 'REFUSED' });
  expect(iiq.scim).toHaveLength(2);
});
test('Basic auth does not retry a refusal', async () => {
  iiq.respond = () => ({ status: 401 });
  await expect(new IiqClient(iiq.url, new BasicAuth('u', 'p'), 2000).getIdentity({ id: 'a' })).rejects.toMatchObject({ code: 'REFUSED' });
  expect(iiq.scim).toHaveLength(1);
});
test('a refused OAuth client, a timeout and a dead server give clear errors', async () => {
  iiq.tokenStatus = 400;
  await expect(client().getIdentity({ id: 'a' })).rejects.toMatchObject({ code: 'REFUSED' });
  iiq.tokenStatus = 200;
  iiq.respond = () => ({ status: 200, delayMs: 1000 });
  await expect(client(150).getIdentity({ id: 'a' })).rejects.toMatchObject({ code: 'TIMEOUT' });
  await expect(new IiqClient('http://127.0.0.1:1', new BasicAuth('u', 'p'), 500).getIdentity({ id: 'a' })).rejects.toMatchObject({ code: 'UNREACHABLE' });
});
test('404 means not found; an empty search means not found', async () => {
  iiq.respond = () => ({ status: 404 });
  expect(await client().getIdentity({ id: 'nope' })).toBeNull();
  iiq.respond = () => listOf();
  expect(await client().getIdentity({ userName: 'nope' })).toBeNull();
});
test('asks for entitlements by name and never sends anything but GET', async () => {
  await client().getIdentity({ userName: 'John Doe' });
  expect(iiq.scim[0]!.query.get('attributes')).toContain('sailpoint:1.0:User:entitlements');
  expect(iiq.scim[0]!.query.get('filter')).toBe('userName eq "John Doe"');
  expect(new Set(iiq.scim.map((r) => r.method))).toEqual(new Set(['GET']));
});
test('status filter pages over matches and admits when older results were not checked', async () => {
  const task = (n: number) => ({ id: `t${n}`, completionStatus: n % 2 ? 'Error' : 'Success' });
  iiq.respond = () => ({ status: 200, body: { totalResults: 500, startIndex: 1, Resources: [1, 2, 3, 4, 5].map(task) } });
  const page = await client().getTaskResults({ status: 'Error', startIndex: 2, limit: 1 });
  expect(page).toMatchObject({ total: 3, searchedNewest: 5, items: [{ id: 't3' }] });
  expect(iiq.scim[0]!.query.get('filter')).toBeNull();
  expect(iiq.scim[0]!.query.get('sortOrder')).toBe('descending');
});
