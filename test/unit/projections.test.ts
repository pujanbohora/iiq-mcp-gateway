import { expect, test } from 'vitest';
import { toEntitlement, toIdentity, toRole, toTaskResult } from '../../src/iiq/projections.js';
import { rawUser } from '../fake-iiq.js';

test('identity: keeps allowed fields and drops everything else', () => {
  const out = toIdentity({ ...rawUser, password: 'LEAK', secretThing: 'LEAK' });
  expect(out).toMatchObject({
    userName: 'John Doe',
    email: 'john.doe@example.com',
    department: 'Engineering',
    manager: { displayName: 'Brian Chen' },
    entitlementsTotal: 1,
  });
  expect(out.entitlements[0]).toEqual({ application: 'Ledger', account: 'jdoe-privin', attribute: 'group_name', value: 'ledger_admins' });
  expect(JSON.stringify(out)).not.toMatch(/LEAK|\$ref|http:/);
});
test('identity: caps entitlements but reports the real total', () => {
  const ext = 'urn:ietf:params:scim:schemas:sailpoint:1.0:User';
  const out = toIdentity({ [ext]: { entitlements: Array.from({ length: 75 }, () => ({ display: 'x' })) } });
  expect([out.entitlements.length, out.entitlementsTotal]).toEqual([50, 75]);
});
test('missing or malformed input gives nulls, not crashes', () => {
  for (const bad of [null, 'text', [], {}]) {
    expect(toIdentity(bad).manager).toBeNull();
    expect(toEntitlement(bad).application).toBeNull();
    expect(toRole(bad).permits).toEqual([]);
    expect(toTaskResult(bad).completionStatus).toBeNull();
  }
});
test('task: limits the number and length of messages', () => {
  const out = toTaskResult({ messages: Array(8).fill('m'.repeat(5000)) });
  expect(out.messages).toHaveLength(5);
  expect(out.messagesTotal).toBe(8);
  expect(out.messages[0]!.length).toBeLessThanOrEqual(601);
});
