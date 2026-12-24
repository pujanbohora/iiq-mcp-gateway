import type { Express } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../../src/app.js';
import { createBrokerApp } from '../../src/broker/broker-app.js';
import { DiagnosticsClient } from '../../src/iiq/diagnostics-client.js';
import { BasicAuth } from '../../src/iiq/iiq-auth.js';
import { IiqClient } from '../../src/iiq/iiq-client.js';
import { createLogger } from '../../src/logger.js';
import type { AuditEvent } from '../../src/security/audit-log.js';
import { Guard } from '../../src/security/guard.js';
import { PolicyEngine } from '../../src/security/policy-engine.js';
import { TokenExchanger } from '../../src/security/token-exchange.js';
import { keycloakKeys, TokenVerifier } from '../../src/security/tokens.js';
import { listOf, rawUser, startFakeIiq, type FakeIiq } from '../fake-iiq.js';
import { CLIENT, RESOURCE, startFakeKeycloak, type FakeKeycloak } from '../fake-keycloak.js';

let iiq: FakeIiq, kc: FakeKeycloak;
const servers: Server[] = [];
let gateway: string, brokerUrl: string;
const audit: AuditEvent[] = [];
const logs: string[] = [];
let auditFails = false;

const EXT = 'urn:ietf:params:scim:schemas:sailpoint:1.0:User';
const admin = { ...rawUser, id: 'adminid', userName: 'spadmin', [EXT]: { capabilities: ['SystemAdministrator'] } };
const hiddenAdmin = { ...rawUser, id: 'adminid2', userName: 'Quiet Admin', [EXT]: { capabilities: ['SystemAdministrator'] } };
const people = [rawUser, admin, hiddenAdmin];
const tx = (identityName: string) => ({ id: identityName, status: 'Failed', application: 'A', identityName, errors: ['e'] });

const start = async (app: Express) => {
  const s = await new Promise<Server>((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  [iiq, kc] = await Promise.all([startFakeIiq(), startFakeKeycloak()]);
  const log = createLogger('debug', (l) => logs.push(l));
  const keys = keycloakKeys(kc.issuer);
  const scim = new IiqClient(iiq.url, new BasicAuth('scim', 'iiq-password'), 2000);
  const diag = new DiagnosticsClient(iiq.url, new BasicAuth('diag', 'iiq-password'), 2000);
  brokerUrl = await start(createBrokerApp({
    ports: {
      getIdentity: (q) => scim.getIdentity(q), resolveTargets: (q) => scim.resolveTargets(q), searchEntitlements: (q) => scim.searchEntitlements(q),
      listRoles: (q) => scim.listRoles(q), getTaskResults: (q) => scim.getTaskResults(q), findTransactions: (q) => diag.findTransactions(q), getTaskError: (q) => diag.getTaskError(q),
    },
    verifier: new TokenVerifier(kc.issuer, 'iiq-broker', keys), actor: CLIENT, log,
  }));
  const guard = new Guard({
    resource: RESOURCE, issuer: kc.issuer, clientId: CLIENT, brokerUrl, timeoutMs: 2000, log,
    verifier: new TokenVerifier(kc.issuer, RESOURCE, keys),
    exchanger: new TokenExchanger({ issuer: kc.issuer, clientId: CLIENT, clientSecret: 'client-secret-value', timeoutMs: 2000 }, new TokenVerifier(kc.issuer, 'iiq-broker', keys)),
    policy: PolicyEngine.fromFile('policies/policies.json'),
    audit: { append: async (e) => { if (auditFails) throw new Error('disk full'); audit.push(e); } },
  });
  gateway = await start(createApp(guard));
});
afterAll(async () => {
  for (const s of servers) { s.closeAllConnections(); s.close(); }
  await Promise.all([iiq.close(), kc.close()]);
});
beforeEach(() => {
  audit.length = 0; iiq.scim.length = 0; kc.requests.length = 0;
  kc.exchangeStatus = 200; kc.exchangeClaims = {}; auditFails = false;
  iiq.respond = (path, q) => {
    if (path.startsWith('/plugin')) return { status: 200, body: { total: 3, items: people.map((p) => tx(p.userName)) } };
    const byId = /^\/Users\/(.+)/.exec(path)?.[1];
    if (byId) { const p = people.find((x) => x.id === byId); return p ? { status: 200, body: p } : { status: 404 }; }
    const name = /userName eq "(.*)"/.exec(q.get('filter') ?? '')?.[1];
    return name === undefined ? listOf() : listOf(...people.filter((p) => p.userName.toLowerCase() === name.toLowerCase()));
  };
});

const post = async (token: string | null, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${gateway}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, text: await res.text(), auth: res.headers.get('www-authenticate') ?? '' };
};
const rpc = (name: string, args: unknown = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
const alice = (more = {}) => kc.userToken('alice', ['iiq:read'], more);
const bob = () => kc.userToken('bob', ['iiq:read', 'iiq:diagnostics']);
const carol = () => kc.userToken('carol', ['iiq:read', 'iiq:diagnostics', 'iiq:privileged-audit']);

test('metadata points to the authorization server', async () => {
  const m = (await (await fetch(`${gateway}/.well-known/oauth-protected-resource/mcp`)).json()) as Record<string, unknown>;
  expect(m).toMatchObject({ resource: RESOURCE, authorization_servers: [kc.issuer] });
});
test('no token: 401 with a pointer to the metadata, for every method', async () => {
  const r = await post(null, rpc('list_roles'));
  expect(r.status).toBe(401);
  expect(r.auth).toContain('resource_metadata="http://localhost:8090/.well-known/oauth-protected-resource/mcp"');
  for (const [method, path] of [['GET', '/mcp'], ['DELETE', '/mcp'], ['POST', '/mcp/'], ['POST', '/MCP']] as const) expect((await fetch(gateway + path, { method })).status).toBe(401);
});
test('bad tokens: 401, one audit entry, no user named, IIQ untouched', async () => {
  const cases: [string, string][] = [
    ['TOKEN_WRONG_AUDIENCE', await alice({ aud: 'http://localhost:9999/other-api' })],
    ['TOKEN_WRONG_ISSUER', await alice({ iss: 'http://evil.example.com' })],
    ['TOKEN_EXPIRED', await kc.userToken('alice', ['iiq:read'], {}, -60)],
    ['TOKEN_BAD_SIGNATURE', await kc.sign({ sub: 'x', azp: 'claude-code', aud: RESOURCE }, 300, kc.strangerKey)],
    ['TOKEN_MALFORMED', await alice({ typ: 'ID' })],
    ['TOKEN_MALFORMED', 'not-a-token'],
    ['TOKEN_MALFORMED', `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"x"}').toString('base64url')}.`],
  ];
  for (const [reason, token] of cases) {
    audit.length = 0;
    const r = await post(token, rpc('list_roles'));
    expect([reason, r.status]).toEqual([reason, 401]);
    expect(r.auth).toContain('error="invalid_token"');
    expect(audit).toMatchObject([{ event: 'AUTH_FAILURE', denial_reason: reason, human_sub: null }]);
  }
  expect(iiq.scim).toHaveLength(0);
});
test('an allowed call runs, and is recorded before and after', async () => {
  const token = await alice();
  const r = await post(token, rpc('get_identity_cube', { userName: 'John Doe' }));
  expect(r.status).toBe(200);
  expect(r.text).toContain('Engineering');
  expect(audit).toMatchObject([
    { event: 'DECISION', policy_decision: 'ALLOW', human_sub: 'id-alice', agent_client: 'claude-code', agent_act: CLIENT, actor_source: 'act', sanitized_args: { userName: 'John Doe' } },
    { event: 'RESULT', outcome: 'OK' },
  ]);
  expect(audit[0]!.correlation_id).toBe(audit[1]!.correlation_id);
  const exchange = kc.requests.find((f) => f.has('subject_token'))!;
  expect(exchange.get('scope')).toBe('iiq:read');
  expect(iiq.scim.every((c) => !c.authorization?.includes(token))).toBe(true);
});
test.each([
  ['by name', { userName: 'spadmin' }],
  ['in capitals', { userName: 'SPADMIN' }],
  ['with spaces around it', { userName: '  spadmin ' }],
  ['by internal id', { id: 'adminid' }],
  ['when only the capability gives it away', { userName: 'Quiet Admin' }],
])('a privileged identity is blocked %s', async (_n, args) => {
  const r = await post(await alice(), rpc('get_identity_cube', args));
  expect(r.status).toBe(403);
  expect(r.auth).toContain('error="insufficient_scope"');
  expect(r.auth).toContain('iiq:privileged-audit');
  expect(r.text).not.toMatch(/admin/i);
  expect(audit).toMatchObject([{ policy_decision: 'DENY', denial_reason: 'PRIVILEGED_TARGET' }]);
  expect((await post(await carol(), rpc('get_identity_cube', args))).status).toBe(200);
});
test('a missing scope is 403 and never reaches the exchange', async () => {
  const r = await post(await alice(), rpc('inspect_task_error', { taskResultId: 'a' }));
  expect(r.status).toBe(403);
  expect(r.auth).toContain('iiq:diagnostics');
  expect(audit).toMatchObject([{ denial_reason: 'MISSING_SCOPE', actor_source: 'may_act' }]);
  expect(kc.requests).toHaveLength(0);
});
test('unknown tools, missing consent and bad arguments are denied and recorded', async () => {
  expect((await post(await bob(), rpc('delete_everything'))).status).toBe(403);
  expect((await post(await alice({ may_act: undefined }), rpc('list_roles'))).status).toBe(403);
  expect((await post(await alice({ may_act: { client_id: 'someone-else' } }), rpc('list_roles'))).status).toBe(403);
  expect((await post(await alice(), rpc('get_identity_cube', { userName: 'a', id: 'b' }))).text).toContain('-32602');
  expect(audit.map((a) => a.denial_reason)).toEqual(['UNKNOWN_TOOL', 'NO_DELEGATION', 'NO_DELEGATION', 'INVALID_ARGUMENTS']);
  expect(iiq.scim).toHaveLength(0);
});
test('lists hide privileged identities, and asking by name is blocked', async () => {
  const seen = async (t: string) => (await post(t, rpc('diagnose_provisioning_failures'))).text;
  const forBob = await seen(await bob());
  expect(forBob).toContain('John Doe');
  expect(forBob).not.toMatch(/spadmin|Quiet Admin/);
  expect(await seen(await carol())).toContain('Quiet Admin');
  expect((await post(await bob(), rpc('diagnose_provisioning_failures', { identityName: 'spadmin' }))).status).toBe(403);
});
test('batches and other body types cannot skip the policy', async () => {
  const t = await alice();
  const call = rpc('get_identity_cube', { userName: 'spadmin' });
  expect((await post(t, [call])).status).toBe(400);
  for (const type of ['text/plain', 'application/json-rpc', 'text/plain; x=application/json', 'application/x-www-form-urlencoded']) {
    const r = await post(t, call, { 'content-type': type });
    expect([type, r.status >= 400]).toEqual([type, true]);
  }
  expect(iiq.scim).toHaveLength(0);
});
test('fails closed when the audit log, the exchange or the lookup fails', async () => {
  auditFails = true;
  expect((await post(await alice(), rpc('list_roles'))).status).toBe(503);
  expect(iiq.scim).toHaveLength(0);
  auditFails = false;
  kc.exchangeStatus = 400;
  expect((await post(await alice(), rpc('list_roles'))).status).toBe(503);
  kc.exchangeStatus = 200;
  iiq.respond = () => ({ status: 500 });
  expect((await post(await alice(), rpc('get_identity_cube', { userName: 'x' }))).status).toBe(503);
  expect(audit.map((a) => a.denial_reason)).toEqual(['EXCHANGE_FAILED', 'TARGET_LOOKUP_FAILED']);
});
test.each([
  ['wider scopes', { scope: 'iiq:read iiq:diagnostics' }],
  ['another user', { sub: 'id-mallory' }],
  ['no actor', { act: undefined }],
  ['another actor', { act: { client_id: 'x' } }],
])('an exchanged token with %s is refused', async (_n, claims) => {
  kc.exchangeClaims = claims;
  expect((await post(await alice(), rpc('list_roles'))).status).toBe(503);
  expect(iiq.scim).toHaveLength(0);
});
test('the broker accepts only fresh delegated tokens, within their scope', async () => {
  const call = async (token: string | null, op = 'listRoles', args: unknown = { startIndex: 1, limit: 1 }) =>
    (await fetch(`${brokerUrl}/v1/${op}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ args }) })).status;
  expect(await call(await kc.delegated('alice', 'iiq:read'))).toBe(200);
  expect(await call(null)).toBe(401);
  expect(await call(await alice())).toBe(401); // the user's own token: wrong audience
  expect(await call(await kc.delegated('alice', 'iiq:read', {}, -30))).toBe(401);
  expect(await call(await kc.delegated('alice', 'iiq:read', { act: undefined }))).toBe(403);
  expect(await call(await kc.delegated('alice', 'iiq:read', { azp: 'other', act: { client_id: 'other' } }))).toBe(403);
  expect(await call(await kc.delegated('alice', 'iiq:read', {}, 3600))).toBe(403);
  expect(await call(await kc.delegated('alice', 'iiq:read'), 'getTaskError', 'a')).toBe(403);
  expect(await call(await kc.delegated('alice', 'iiq:read'), 'deleteIdentity')).toBe(404);
  expect(await call(await kc.delegated('alice', 'iiq:read'), 'listRoles', { startIndex: 1, limit: 5000 })).toBe(400);
});
test('logs hold no tokens or secrets', () => {
  expect(logs.length).toBeGreaterThan(10);
  expect(logs.join('\n')).not.toMatch(/eyJ|iiq-password|client-secret-value|Bearer/);
});
