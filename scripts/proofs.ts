/**
 * Three security proofs against the running gateway, broker, Keycloak and IIQ. Read-only.
 * Start everything first (npm run dev), then: npm run proofs [1|2|3]
 */
import { readFileSync } from 'node:fs';
import { verifyChain, type AuditEntry } from '../src/security/audit-log.js';
import { claims, login } from './lib/login.js';

const GATEWAY = process.env['GATEWAY_RESOURCE'] ?? 'http://localhost:8090/mcp';
const AUDIT = process.env['AUDIT_FILE'] ?? 'var/audit.jsonl';
const ADMIN = process.env['PROOF_ADMIN'] ?? 'spadmin';
let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
};

async function call(token: string | null, name: string, args: object) {
  const res = await fetch(GATEWAY, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const text = await res.text();
  const message = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as { result?: { isError?: boolean; content: { text: string }[] } };
  return {
    status: res.status,
    challenge: res.headers.get('www-authenticate') ?? '',
    id: res.headers.get('x-correlation-id'),
    data: message.result && !message.result.isError ? JSON.parse(message.result.content[0]!.text) : undefined,
  };
}
const entries = (id: string | null) =>
  readFileSync(AUDIT, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as AuditEntry).filter((e) => e.correlation_id === id);

const proofs: Record<string, [string, () => Promise<void>]> = {
  '1': ['Confused deputy: a valid token for another application is refused', async () => {
    const [good, other] = await Promise.all([login('alice-analyst', ['iiq:read']), login('alice-analyst', ['iiq:read'], 'other-api')]);
    const [a, b] = [claims(good), claims(other)];
    check('both tokens have the same user, issuer and scope', a['sub'] === b['sub'] && a['iss'] === b['iss'] && a['scope'] === b['scope']);
    console.log(`        audiences: ${JSON.stringify(a['aud'])} and ${JSON.stringify(b['aud'])}`);
    const none = await call(null, 'list_roles', {});
    check('no token gives 401 and points to the metadata', none.status === 401 && none.challenge.includes('resource_metadata='));
    const refused = await call(other, 'list_roles', {});
    check('the other application\'s token gives 401', refused.status === 401 && refused.challenge.includes('invalid_token'), String(refused.status));
    check('the log says why', entries(refused.id)[0]?.denial_reason === 'TOKEN_WRONG_AUDIENCE', entries(refused.id)[0]?.denial_reason ?? 'no entry');
    check('the right token gives 200', (await call(good, 'list_roles', {})).status === 200);
  }],
  '2': ['Privilege block: an analyst cannot look up an administrator', async () => {
    const [alice, carol] = await Promise.all([
      login('alice-analyst', ['iiq:read', 'iiq:privileged-audit']),
      login('carol-auditor', ['iiq:read', 'iiq:privileged-audit']),
    ]);
    check('Alice asked for iiq:privileged-audit, and Keycloak did not grant it', !String(claims(alice)['scope']).includes('privileged'), String(claims(alice)['scope']));
    const seen = await call(carol, 'get_identity_cube', { userName: ADMIN });
    check(`Carol, an auditor, can look up ${ADMIN}`, seen.status === 200 && seen.data?.found === true, String(seen.status));
    const ways: [string, object][] = [['by name', { userName: ADMIN }], ['in capitals', { userName: ADMIN.toUpperCase() }], ['by internal id', { id: seen.data?.identity?.id }]];
    for (const [how, args] of ways) {
      const r = await call(alice, 'get_identity_cube', args);
      const e = entries(r.id)[0];
      check(`Alice is blocked ${how}`, r.status === 403 && e?.policy_decision === 'DENY' && e.denial_reason === 'PRIVILEGED_TARGET', `${r.status} ${e?.denial_reason}`);
    }
  }],
  '3': ['Audit trail: every call names the human and the agent, and edits show', async () => {
    const bob = await login('bob-engineer', ['iiq:read', 'iiq:diagnostics']);
    const r = await call(bob, 'diagnose_provisioning_failures', { limit: 1 });
    check('Bob runs a diagnostic', r.status === 200 && r.data !== undefined, String(r.status));
    const [decision, result] = entries(r.id);
    check('the entry names Bob (sub)', decision?.human_sub === claims(bob)['sub'] && decision?.human_username === 'bob-engineer', decision?.human_username ?? '');
    check('the entry names the agent, from the signed act claim', decision?.agent_act === 'iiq-mcp-gateway' && decision.actor_source === 'act', `${decision?.agent_act} for ${decision?.agent_client}`);
    check('the outcome is recorded too', result?.event === 'RESULT' && result.outcome === 'OK');
    const text = readFileSync(AUDIT, 'utf8');
    const intact = verifyChain(text);
    check('the chain is unbroken', intact.ok, intact.ok ? `${intact.entries} entries` : `line ${intact.line}`);
    const forged = verifyChain(text.replace(JSON.stringify(decision!.entry_hash), '\u0000').replace('bob-engineer', 'bob-engineex').replace('\u0000', JSON.stringify(decision!.entry_hash)));
    check('changing one letter in a copy is detected', !forged.ok, forged.ok ? '' : `line ${forged.line}: ${forged.problem}`);
  }],
};

for (const n of process.argv[2] ? [process.argv[2]] : Object.keys(proofs)) {
  const proof = proofs[n];
  if (!proof) throw new Error('Usage: npm run proofs [1|2|3]');
  console.log(`Proof ${n}. ${proof[0]}`);
  await proof[1]().catch((e: unknown) => check('finished', false, String(e)));
}
console.log(failures ? `${failures} check(s) failed` : 'All proofs passed');
process.exitCode = failures ? 1 : 0;
