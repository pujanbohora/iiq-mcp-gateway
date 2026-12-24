import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { DiagnosticsClient } from './iiq/diagnostics-client.js';
import { BasicAuth, createAuth } from './iiq/iiq-auth.js';
import { IiqClient } from './iiq/iiq-client.js';
import { createLogger } from './logger.js';

let config: Config;
try {
  config = loadConfig(process.env);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

const log = createLogger(config.LOG_LEVEL);
if (config.IIQ_AUTH_MODE === 'basic') log.warn('Using Basic auth to IdentityIQ. This is for local smoke tests only.');

const iiq = new IiqClient(config.IIQ_BASE_URL, createAuth(config), config.IIQ_TIMEOUT_MS);
const diagnostics = config.IIQ_DIAG_USER
  ? new DiagnosticsClient(config.IIQ_BASE_URL, new BasicAuth(config.IIQ_DIAG_USER, config.IIQ_DIAG_PASSWORD!), config.IIQ_TIMEOUT_MS)
  : undefined;
const { app, close } = createApp({ iiq, diagnostics, log });

const listener = app.listen(config.GATEWAY_PORT, config.GATEWAY_HOST, (error?: Error) => {
  if (error) {
    log.error('could not start', { detail: error.message });
    process.exit(1);
  }
  log.info('gateway ready', { url: `http://${config.GATEWAY_HOST}:${config.GATEWAY_PORT}/mcp`, iiqAuth: config.IIQ_AUTH_MODE, diagnostics: diagnostics !== undefined });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    listener.close();
    void close().finally(() => process.exit(0));
  });
}
