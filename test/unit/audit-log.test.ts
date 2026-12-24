import { appendFileSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { AuditLog, GENESIS, sanitizeArgs, verifyChain, type AuditEvent } from '../../src/security/audit-log.js';

const event = (tool_name: string): AuditEvent => ({
  event: 'DECISION', correlation_id: 'c', human_sub: 'u', human_username: 'alice', agent_client: 'claude-code', agent_act: 'gw',
  actor_source: 'act', tool_name, sanitized_args: { b: 1, a: 'x' }, policy_decision: 'ALLOW', denial_reason: null, policy_hash: 'h',
});
const fresh = () => join(mkdtempSync(join(tmpdir(), 'audit-')), 'audit.jsonl');
async function written(n: number) {
  const path = fresh();
  const log = await AuditLog.open(path);
  await Promise.all(Array.from({ length: n }, (_, i) => log.append(event(`t${i}`))));
  await log.close();
  return { path, text: readFileSync(path, 'utf8') };
}

test('parallel writes form one valid chain in a private file', async () => {
  const { path, text } = await written(50);
  expect(verifyChain(text)).toMatchObject({ ok: true, entries: 50 });
  expect(JSON.parse(text.split('\n')[0]!).prev_hash).toBe(GENESIS);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});
test('continues the chain after a restart', async () => {
  const { path } = await written(2);
  const log = await AuditLog.open(path);
  await log.append(event('later'));
  await log.close();
  expect(verifyChain(readFileSync(path, 'utf8'))).toMatchObject({ ok: true, entries: 3 });
});
test('names the line that was edited, removed or moved', async () => {
  const { text } = await written(4);
  const l = text.trimEnd().split('\n');
  const join_ = (x: string[]) => `${x.join('\n')}\n`;
  expect(verifyChain(text.replace('"tool_name":"t1"', '"tool_name":"tX"'))).toMatchObject({ ok: false, line: 2 });
  expect(verifyChain(join_([l[0]!, l[2]!, l[3]!]))).toMatchObject({ ok: false, line: 2 });
  expect(verifyChain(join_([l[0]!, l[2]!, l[1]!, l[3]!]))).toMatchObject({ ok: false, line: 2 });
  expect(verifyChain(text.replace('{"actor_source"', '{"tool_name":"fake","actor_source"'))).toMatchObject({ ok: false, line: 1 });
  expect(verifyChain(text.slice(0, -1))).toMatchObject({ ok: false });
});
test('a saved head reveals a log that was cut short', async () => {
  const { text } = await written(3);
  const full = verifyChain(text);
  const head = full.ok ? full.head : '';
  const cut = `${text.trimEnd().split('\n').slice(0, 2).join('\n')}\n`;
  expect(verifyChain(cut).ok).toBe(true); // the chain alone cannot see this
  expect(verifyChain(cut, head)).toMatchObject({ ok: false });
  expect(verifyChain(text, head).ok).toBe(true);
});
test('refuses to continue a damaged log', async () => {
  const { path, text } = await written(2);
  writeFileSync(path, text.replace('alice', 'mallory'));
  await expect(AuditLog.open(path)).rejects.toThrow(/damaged at line 1/);
  const other = await written(1);
  appendFileSync(other.path, '{"half":');
  await expect(AuditLog.open(other.path)).rejects.toThrow(/damaged/);
});
test('arguments are shortened and secrets removed by name', () => {
  expect(sanitizeArgs({ userName: 'spadmin', password: 'p', deep: { apiToken: 't', long: 'x'.repeat(300) } })).toEqual({
    userName: 'spadmin', password: '[redacted]', deep: { apiToken: '[redacted]', long: `${'x'.repeat(200)}...` },
  });
});
