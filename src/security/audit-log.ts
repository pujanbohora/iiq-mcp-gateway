import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';

export const GENESIS = '0'.repeat(64);

export interface AuditEvent {
  event: 'DECISION' | 'RESULT' | 'AUTH_FAILURE';
  correlation_id: string;
  human_sub: string | null;
  human_username: string | null;
  /** The program the human is using, such as claude-code. */
  agent_client: string | null;
  /** Who acts for the human. */
  agent_act: string | null;
  /** Which signed claim agent_act came from. */
  actor_source: 'act' | 'may_act' | null;
  tool_name: string | null;
  sanitized_args: unknown;
  policy_decision: 'ALLOW' | 'DENY' | null;
  denial_reason: string | null;
  policy_hash: string | null;
  outcome?: string;
  duration_ms?: number;
}
export type AuditEntry = AuditEvent & { seq: number; timestamp: string; prev_hash: string; entry_hash: string };

/** JSON with sorted keys, so that the same content always gives the same hash. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const parts = Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${parts.map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
const hashOf = (entry: object) => createHash('sha256').update(canonical(entry)).digest('hex');

export type Verification = { ok: true; entries: number; head: string } | { ok: false; line: number; problem: string };

/** Checks every hash and link. With `expectedHead`, also proves that the end was not cut off or rebuilt. */
export function verifyChain(text: string, expectedHead?: string): Verification {
  const lines = text.split('\n');
  if (lines.pop() !== '') return { ok: false, line: lines.length + 1, problem: 'the last line is incomplete' };
  let prev = GENESIS;
  let headSeen = expectedHead === undefined || expectedHead === GENESIS;
  for (const [i, line] of lines.entries()) {
    const bad = (problem: string): Verification => ({ ok: false, line: i + 1, problem });
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return bad('not valid JSON');
    }
    if (entry === null || typeof entry !== 'object') return bad('not an entry');
    const { entry_hash, ...rest } = entry;
    // Comparing the text too catches edits that JSON parsing would hide, such as a duplicate key.
    if (hashOf(rest) !== entry_hash || canonical(entry) !== line) return bad('the content does not match its hash');
    if (entry['prev_hash'] !== prev) return bad('it does not follow the line before it');
    if (entry['seq'] !== i + 1) return bad('the sequence number is wrong');
    prev = entry_hash as string;
    headSeen ||= prev === expectedHead;
  }
  if (!headSeen) return { ok: false, line: lines.length, problem: 'the saved head hash is not in this file' };
  return { ok: true, entries: lines.length, head: prev };
}

/** Appends hash-chained entries. Writes are queued, so parallel calls cannot fork the chain. */
export class AuditLog {
  #queue: Promise<unknown> = Promise.resolve();
  #broken = false;

  private constructor(
    private readonly file: FileHandle,
    private seq: number,
    private head: string,
  ) {}

  /** Throws when an existing file fails verification, rather than adding to a damaged log. */
  static async open(path: string): Promise<AuditLog> {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    let text = '';
    try {
      text = readFileSync(path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const state = text === '' ? ({ ok: true, entries: 0, head: GENESIS } as const) : verifyChain(text);
    if (!state.ok) throw new Error(`The audit log ${path} is damaged at line ${state.line}: ${state.problem}. Keep it as evidence and move it away to start a new one.`);
    return new AuditLog(await open(path, 'a', 0o600), state.entries, state.head);
  }

  /** Resolves once the entry is on disk. */
  append(event: AuditEvent): Promise<void> {
    const write = this.#queue.then(async () => {
      if (this.#broken) throw new Error('The audit log stopped after a failed write');
      const body = { ...event, seq: this.seq + 1, timestamp: new Date().toISOString(), prev_hash: this.head };
      const entry_hash = hashOf(body);
      try {
        await this.file.appendFile(`${canonical({ ...body, entry_hash })}\n`);
        await this.file.datasync();
      } catch (e) {
        this.#broken = true; // the line may be half written
        throw e;
      }
      this.seq++;
      this.head = entry_hash;
    });
    this.#queue = write.catch(() => undefined);
    return write;
  }

  async close(): Promise<void> {
    await this.#queue;
    await this.file.close();
  }
}

const SECRET_KEY = /pass|secret|token|authorization|credential/i;
/** Arguments as they may be logged: short, and without anything that looks like a secret by name. */
export function sanitizeArgs(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return v.length > 200 ? `${v.slice(0, 200)}...` : v;
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v !== 'object' || depth > 3) return '[omitted]';
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => sanitizeArgs(x, depth + 1));
  return Object.fromEntries(
    Object.entries(v).slice(0, 20).map(([k, x]) => [k.slice(0, 60), SECRET_KEY.test(k) ? '[redacted]' : sanitizeArgs(x, depth + 1)]),
  );
}
