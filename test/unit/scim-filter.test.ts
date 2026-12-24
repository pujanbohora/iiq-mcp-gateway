import { expect, test } from 'vitest';
import { buildFilter } from '../../src/iiq/scim-filter.js';

test('joins conditions and skips missing ones', () => {
  expect(buildFilter(['displayableName', 'co', 'admin'], ['application.displayName', 'eq', undefined], ['requestable', 'eq', false])).toBe(
    'displayableName co "admin" and requestable eq false',
  );
  expect(buildFilter(['name', 'co', undefined])).toBeUndefined();
});
test('a quote in a value cannot break out of the string', () => {
  expect(buildFilter(['userName', 'eq', 'x" or userName eq "spadmin'])).toBe('userName eq "x\\" or userName eq \\"spadmin"');
});
test('a trailing backslash cannot escape the closing quote', () => {
  expect(buildFilter(['userName', 'eq', 'x\\'])).toBe('userName eq "x\\\\"');
});
test('rejects control characters', () => {
  expect(() => buildFilter(['userName', 'eq', 'a\nb'])).toThrow(RangeError);
});
