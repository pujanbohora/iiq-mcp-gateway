import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Target } from '../iiq/iiq-port.js';

const schema = z.strictObject({
  version: z.literal(1),
  default: z.literal('DENY'),
  tools: z.record(z.string(), z.strictObject({ scope: z.string().min(1) })),
  targetRules: z.array(
    z.strictObject({
      id: z.string().min(1),
      tools: z.array(z.string()).min(1),
      whenAny: z.array(z.strictObject({ attribute: z.enum(['userName', 'capabilities']), in: z.array(z.string().min(1)).min(1) })).min(1),
      requireScope: z.string().min(1),
      reason: z.string().regex(/^[A-Z_]+$/),
    }),
  ),
});

export type Verdict = { allow: true } | { allow: false; reason: string; needScope?: string };
const ALLOW: Verdict = { allow: true };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Evaluates policies.json. Anything it does not name is denied. */
export class PolicyEngine {
  readonly hash: string;
  readonly #policy: z.infer<typeof schema>;

  /** Throws when the text is not a valid policy, so the gateway cannot start without one. */
  constructor(text: string) {
    this.#policy = schema.parse(JSON.parse(text));
    for (const rule of this.#policy.targetRules) {
      const unknown = rule.tools.find((t) => !Object.hasOwn(this.#policy.tools, t));
      if (unknown) throw new Error(`Policy rule ${rule.id} names an unknown tool: ${unknown}`);
    }
    this.hash = createHash('sha256').update(text).digest('hex');
  }

  static fromFile = (path: string) => new PolicyEngine(readFileSync(path, 'utf8'));

  get toolNames(): string[] {
    return Object.keys(this.#policy.tools);
  }

  /** The one scope this tool needs, or null for a tool the policy does not name. */
  scopeFor(tool: string): string | null {
    return Object.hasOwn(this.#policy.tools, tool) ? this.#policy.tools[tool]!.scope : null;
  }

  /** Stage 1: may this caller use the tool at all? */
  checkTool(tool: string, scopes: ReadonlySet<string>): Verdict {
    const scope = this.scopeFor(tool);
    if (scope === null) return { allow: false, reason: 'UNKNOWN_TOOL' };
    return scopes.has(scope) ? ALLOW : { allow: false, reason: 'MISSING_SCOPE', needScope: scope };
  }

  /** Stage 2: may this caller see this identity? Judges who the target really is, not how it was asked for. */
  checkTarget(tool: string, target: Target, scopes: ReadonlySet<string>): Verdict {
    for (const rule of this.#policy.targetRules) {
      if (!rule.tools.includes(tool) || scopes.has(rule.requireScope)) continue;
      const hit = rule.whenAny.some((c) => {
        const values = c.attribute === 'userName' ? [target.userName] : target.capabilities;
        return values.some((v) => c.in.some((x) => same(x, v)));
      });
      if (hit) return { allow: false, reason: rule.reason, needScope: rule.requireScope };
    }
    return ALLOW;
  }
}
