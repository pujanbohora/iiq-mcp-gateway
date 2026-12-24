import { expect, test } from 'vitest';
import { createLogger } from '../../src/logger.js';

test('redacts secret-looking fields at any depth and respects the level', () => {
  const lines: string[] = [];
  const log = createLogger('info', (l) => lines.push(l));
  log.debug('hidden');
  log.info('hi', { a: { access_token: 'LEAK', list: [{ clientSecret: 'LEAK' }] }, Authorization: 'LEAK', tool: 'x' });
  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain('LEAK');
  expect(lines[0]).toContain('"tool":"x"');
});
