import { createApp } from './app.js';
import { loadGatewayConfig, loadOrExit } from './config.js';
import { createLogger } from './logger.js';
import { TOOL_INPUTS } from './mcp/server.js';
import { AuditLog } from './security/audit-log.js';
import { Guard } from './security/guard.js';
import { PolicyEngine } from './security/policy-engine.js';
import { TokenExchanger } from './security/token-exchange.js';
import { keycloakKeys, TokenVerifier } from './security/tokens.js';
import { listen } from './serve.js';

const c = loadOrExit(loadGatewayConfig);
const log = createLogger(c.LOG_LEVEL);

async function start() {
  const policy = PolicyEngine.fromFile(c.POLICY_FILE);
  const missing = policy.toolNames.filter((t) => !TOOL_INPUTS.has(t));
  if (missing.length) throw new Error(`The policy names unknown tools: ${missing.join(', ')}`);
  const audit = await AuditLog.open(c.AUDIT_FILE);
  const keys = keycloakKeys(c.OIDC_ISSUER);
  const guard = new Guard({
    resource: c.GATEWAY_RESOURCE,
    issuer: c.OIDC_ISSUER,
    clientId: c.GATEWAY_CLIENT_ID,
    brokerUrl: c.BROKER_URL,
    timeoutMs: c.UPSTREAM_TIMEOUT_MS,
    verifier: new TokenVerifier(c.OIDC_ISSUER, c.GATEWAY_RESOURCE, keys),
    exchanger: new TokenExchanger(
      { issuer: c.OIDC_ISSUER, clientId: c.GATEWAY_CLIENT_ID, clientSecret: c.GATEWAY_CLIENT_SECRET, timeoutMs: c.UPSTREAM_TIMEOUT_MS },
      new TokenVerifier(c.OIDC_ISSUER, c.BROKER_AUDIENCE, keys),
    ),
    policy,
    audit,
    log,
  });
  listen(createApp(guard), c.GATEWAY_HOST, c.GATEWAY_PORT, log, 'gateway', () => audit.close());
}

start().catch((e: unknown) => {
  log.error('gateway could not start', { detail: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
