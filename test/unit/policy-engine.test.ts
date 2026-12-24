import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { TOOL_INPUTS } from '../../src/mcp/server.js';
import { PolicyEngine } from '../../src/security/policy-engine.js';

const text = readFileSync('policies/policies.json', 'utf8');
const policy = new PolicyEngine(text);
const s = (...x: string[]) => new Set(x);

test('covers exactly the tools that exist', () => {
  expect(policy.toolNames.sort()).toEqual([...TOOL_INPUTS.keys()].sort());
});
test.each(['nope', '', 'constructor', '__proto__', 'toString', 'GET_IDENTITY_CUBE'])('denies the unknown tool %j', (tool) => {
  expect(policy.checkTool(tool, s('iiq:read', 'iiq:diagnostics'))).toEqual({ allow: false, reason: 'UNKNOWN_TOOL' });
});
test('needs the scope of the tool', () => {
  expect(policy.checkTool('list_roles', s('iiq:read')).allow).toBe(true);
  expect(policy.checkTool('inspect_task_error', s('iiq:read'))).toEqual({ allow: false, reason: 'MISSING_SCOPE', needScope: 'iiq:diagnostics' });
});
test.each([
  { userName: 'spadmin', capabilities: [] },
  { userName: 'SPADMIN', capabilities: [] },
  { userName: 'harmless name', capabilities: ['HelpDesk', 'SystemAdministrator'] },
])('protects %j', (target) => {
  expect(policy.checkTarget('get_identity_cube', target, s('iiq:read')).allow).toBe(false);
  expect(policy.checkTarget('get_identity_cube', target, s('iiq:read', 'iiq:privileged-audit')).allow).toBe(true);
});
test('allows ordinary identities', () => {
  expect(policy.checkTarget('get_identity_cube', { userName: 'Alex Kim', capabilities: ['HelpDesk'] }, s('iiq:read')).allow).toBe(true);
});
test.each([
  ['a default of ALLOW', (p: any) => (p.default = 'ALLOW')],
  ['an unknown key', (p: any) => (p.targetRule = [])],
  ['a rule for a tool that does not exist', (p: any) => (p.targetRules[0].tools = ['get_identity'])],
  ['a misspelled attribute', (p: any) => (p.targetRules[0].whenAny[0].attribute = 'username')],
])('refuses to load a policy with %s', (_n, change) => {
  const p = JSON.parse(text);
  change(p);
  expect(() => new PolicyEngine(JSON.stringify(p))).toThrow();
});
