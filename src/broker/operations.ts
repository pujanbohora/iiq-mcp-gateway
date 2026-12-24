import { z } from 'zod';
import { TASK_STATUSES, TRANSACTION_STATUSES, type DiagnosticsPort, type IiqPort, type TargetPort } from '../iiq/iiq-port.js';

export type Ports = IiqPort & DiagnosticsPort & TargetPort;

const text = z.string().min(1).max(200);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const ref = z.union([z.strictObject({ userName: text }), z.strictObject({ id })]);
const page = { startIndex: z.int().min(1).max(100_000), limit: z.int().min(1).max(50) };
const since = z.iso.datetime().optional();

const op = <S extends z.ZodType>(scopes: string[], input: S, run: (ports: Ports, q: z.output<S>) => Promise<unknown>) => ({
  /** Any one of these scopes is enough. */
  scopes,
  call: async (ports: Ports, raw: unknown) => {
    const parsed = input.safeParse(raw);
    return parsed.success ? { ok: true as const, result: await run(ports, parsed.data) } : { ok: false as const };
  },
});

/** Everything the broker can do. There is no operation that writes. */
export const OPERATIONS = new Map([
  ['resolveTargets', op(['iiq:read', 'iiq:diagnostics'], z.array(ref).max(50), (p, q) => p.resolveTargets(q))],
  ['getIdentity', op(['iiq:read'], ref, (p, q) => p.getIdentity(q))],
  [
    'searchEntitlements',
    op(
      ['iiq:read'],
      z.strictObject({ ...page, nameContains: text.optional(), application: text.optional(), attribute: text.optional(), requestable: z.boolean().optional() }),
      (p, q) => p.searchEntitlements(q),
    ),
  ],
  ['listRoles', op(['iiq:read'], z.strictObject({ ...page, nameContains: text.optional(), type: text.optional(), active: z.boolean().optional() }), (p, q) => p.listRoles(q))],
  [
    'getTaskResults',
    op(['iiq:read'], z.strictObject({ ...page, nameContains: text.optional(), status: z.enum(TASK_STATUSES).optional(), since }), (p, q) => p.getTaskResults(q)),
  ],
  [
    'findTransactions',
    op(
      ['iiq:diagnostics'],
      z.strictObject({ limit: page.limit, status: z.enum(TRANSACTION_STATUSES), identityName: text.optional(), application: text.optional(), since }),
      (p, q) => p.findTransactions(q),
    ),
  ],
  ['getTaskError', op(['iiq:diagnostics'], id, (p, q) => p.getTaskError(q))],
]);
