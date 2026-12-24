import { z } from 'zod';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const isLoopback = (host: string): boolean => LOOPBACK.has(host.toLowerCase());

const blankToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optional = z.preprocess(blankToUndefined, z.string().optional());

const schema = z
  .object({
    IIQ_BASE_URL: z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, '')),
    IIQ_AUTH_MODE: z.enum(['oauth', 'basic']).default('oauth'),
    IIQ_OAUTH_CLIENT_ID: optional,
    IIQ_OAUTH_CLIENT_SECRET: optional,
    IIQ_BASIC_USER: optional,
    IIQ_BASIC_PASSWORD: optional,
    IIQ_DIAG_USER: optional,
    IIQ_DIAG_PASSWORD: optional,
    IIQ_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(15_000),
    GATEWAY_HOST: z.string().default('127.0.0.1'),
    GATEWAY_PORT: z.coerce.number().int().min(0).max(65_535).default(8090),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((c, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    const url = new URL(c.IIQ_BASE_URL);
    if (url.protocol === 'http:' && !isLoopback(url.hostname)) {
      fail('IIQ_BASE_URL', 'must use https unless IIQ is on this machine');
    }
    if (c.IIQ_AUTH_MODE === 'oauth') {
      if (!c.IIQ_OAUTH_CLIENT_ID) fail('IIQ_OAUTH_CLIENT_ID', 'is required when IIQ_AUTH_MODE=oauth');
      if (!c.IIQ_OAUTH_CLIENT_SECRET) fail('IIQ_OAUTH_CLIENT_SECRET', 'is required when IIQ_AUTH_MODE=oauth');
    } else {
      if (!isLoopback(url.hostname)) fail('IIQ_AUTH_MODE', 'basic is only allowed when IIQ is on this machine');
      if (!c.IIQ_BASIC_USER) fail('IIQ_BASIC_USER', 'is required when IIQ_AUTH_MODE=basic');
      if (!c.IIQ_BASIC_PASSWORD) fail('IIQ_BASIC_PASSWORD', 'is required when IIQ_AUTH_MODE=basic');
    }
    if (c.IIQ_DIAG_USER && !c.IIQ_DIAG_PASSWORD) fail('IIQ_DIAG_PASSWORD', 'is required when IIQ_DIAG_USER is set');
    // There is no client login yet, so the gateway must not be reachable from the network.
    if (!isLoopback(c.GATEWAY_HOST)) fail('GATEWAY_HOST', 'must be a loopback address until Phase 3 adds login');
  });

export type Config = z.infer<typeof schema>;

/** Reads and checks settings from the environment. Error messages name the setting, never its value. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
}
