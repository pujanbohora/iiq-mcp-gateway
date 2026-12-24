import { z } from 'zod';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const isLoopback = (host: string): boolean => LOOPBACK.has(host.toLowerCase());

const blankToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optional = z.preprocess(blankToUndefined, z.string().optional());
const required = z.preprocess(blankToUndefined, z.string({ error: 'is required' }));
/** Secrets and tokens travel over these URLs, so plain http is only for this machine. */
const safeUrl = z
  .url({ protocol: /^https?$/ })
  .transform((u) => u.replace(/\/+$/, ''))
  .refine((u) => u.startsWith('https:') || isLoopback(new URL(u).hostname), 'must use https unless it is on this machine');
const localHost = z.string().default('127.0.0.1').refine(isLoopback, 'must be a loopback address, because this build has no TLS');
const port = (fallback: number) => z.coerce.number().int().min(0).max(65_535).default(fallback);
const timeout = z.coerce.number().int().min(100).max(120_000).default(15_000);
const logLevel = z.enum(['debug', 'info', 'warn', 'error']).default('info');
const issuer = safeUrl.default('http://localhost:8180/realms/agentic-iam');

const gatewaySchema = z.object({
  GATEWAY_HOST: localHost,
  GATEWAY_PORT: port(8090),
  /** The gateway's public address. Tokens must name it as their audience. */
  GATEWAY_RESOURCE: safeUrl.default('http://localhost:8090/mcp'),
  OIDC_ISSUER: issuer,
  GATEWAY_CLIENT_ID: z.string().default('iiq-mcp-gateway'),
  GATEWAY_CLIENT_SECRET: required,
  BROKER_URL: safeUrl.default('http://127.0.0.1:8091'),
  BROKER_AUDIENCE: z.string().default('iiq-broker'),
  POLICY_FILE: z.string().default('policies/policies.json'),
  AUDIT_FILE: z.string().default('var/audit.jsonl'),
  UPSTREAM_TIMEOUT_MS: timeout,
  LOG_LEVEL: logLevel,
});

const brokerSchema = z
  .object({
    BROKER_HOST: localHost,
    BROKER_PORT: port(8091),
    BROKER_AUDIENCE: z.string().default('iiq-broker'),
    /** The only client that may act for users. */
    BROKER_ACTOR: z.string().default('iiq-mcp-gateway'),
    OIDC_ISSUER: issuer,
    IIQ_BASE_URL: safeUrl,
    IIQ_AUTH_MODE: z.enum(['oauth', 'basic']).default('oauth'),
    IIQ_OAUTH_CLIENT_ID: optional,
    IIQ_OAUTH_CLIENT_SECRET: optional,
    IIQ_BASIC_USER: optional,
    IIQ_BASIC_PASSWORD: optional,
    IIQ_DIAG_USER: optional,
    IIQ_DIAG_PASSWORD: optional,
    IIQ_TIMEOUT_MS: timeout,
    LOG_LEVEL: logLevel,
  })
  .superRefine((c, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (c.IIQ_AUTH_MODE === 'oauth') {
      if (!c.IIQ_OAUTH_CLIENT_ID) fail('IIQ_OAUTH_CLIENT_ID', 'is required when IIQ_AUTH_MODE=oauth');
      if (!c.IIQ_OAUTH_CLIENT_SECRET) fail('IIQ_OAUTH_CLIENT_SECRET', 'is required when IIQ_AUTH_MODE=oauth');
    } else {
      if (!isLoopback(new URL(c.IIQ_BASE_URL).hostname)) fail('IIQ_AUTH_MODE', 'basic is only allowed when IIQ is on this machine');
      if (!c.IIQ_BASIC_USER) fail('IIQ_BASIC_USER', 'is required when IIQ_AUTH_MODE=basic');
      if (!c.IIQ_BASIC_PASSWORD) fail('IIQ_BASIC_PASSWORD', 'is required when IIQ_AUTH_MODE=basic');
    }
    if (c.IIQ_DIAG_USER && !c.IIQ_DIAG_PASSWORD) fail('IIQ_DIAG_PASSWORD', 'is required when IIQ_DIAG_USER is set');
  });

export type GatewayConfig = z.infer<typeof gatewaySchema>;
export type BrokerConfig = z.infer<typeof brokerSchema>;
type Env = Record<string, string | undefined>;

/** Error messages name the setting, never its value. */
function load<T>(schema: z.ZodType<T>, env: Env): T {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
}

/** The gateway refuses to start if it is given IIQ credentials, because only the broker may hold them. */
export function loadGatewayConfig(env: Env): GatewayConfig {
  const leaked = Object.keys(env).filter((k) => /^IIQ_.*(SECRET|PASSWORD)$/.test(k) && env[k]);
  if (leaked.length) throw new Error(`Invalid configuration:\n  ${leaked.join(', ')}: belongs in .env.broker, not in the gateway`);
  return load(gatewaySchema, env);
}
export const loadBrokerConfig = (env: Env): BrokerConfig => load(brokerSchema, env);

/** Runs a loader for a main program: prints the problem and exits instead of throwing. */
export function loadOrExit<T>(loader: (env: Env) => T): T {
  try {
    return loader(process.env);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
