/** Checks the audit log's hash chain. Usage: npm run audit:verify -- [file] [saved head hash] */
import { readFileSync } from 'node:fs';
import { verifyChain } from '../src/security/audit-log.js';

const [file = 'var/audit.jsonl', head] = process.argv.slice(2);
const result = verifyChain(readFileSync(file, 'utf8'), head);
if (result.ok) console.log(`PASS  ${result.entries} entries, unbroken\nhead  ${result.head}\nSave the head hash somewhere else. Checking against it later also reveals a log that was cut short or rebuilt.`);
else console.log(`FAIL  line ${result.line}: ${result.problem}`);
process.exitCode = result.ok ? 0 : 1;
