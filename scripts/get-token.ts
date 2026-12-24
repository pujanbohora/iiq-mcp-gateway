/** Prints an access token for a lab test user, for use with curl. Usage: npx tsx scripts/get-token.ts alice|bob|carol */
import { login, type TestUser } from './lib/login.js';

const USERS: Record<string, [TestUser, string[]]> = {
  alice: ['alice-analyst', ['iiq:read']],
  bob: ['bob-engineer', ['iiq:read', 'iiq:diagnostics']],
  carol: ['carol-auditor', ['iiq:read', 'iiq:diagnostics', 'iiq:privileged-audit']],
};
const chosen = USERS[process.argv[2] ?? ''];
if (!chosen) {
  console.error('Usage: npx tsx scripts/get-token.ts alice|bob|carol');
  process.exit(2);
}
console.log(await login(...chosen));
