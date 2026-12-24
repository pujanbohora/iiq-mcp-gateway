import { loadBrokerConfig, loadOrExit } from '../config.js';
import { DiagnosticsClient } from '../iiq/diagnostics-client.js';
import { BasicAuth, createAuth } from '../iiq/iiq-auth.js';
import { IiqClient } from '../iiq/iiq-client.js';
import { IiqError, type DiagnosticsPort } from '../iiq/iiq-port.js';
import { createLogger } from '../logger.js';
import { keycloakKeys, TokenVerifier } from '../security/tokens.js';
import { listen } from '../serve.js';
import { createBrokerApp } from './broker-app.js';

const c = loadOrExit(loadBrokerConfig);
const log = createLogger(c.LOG_LEVEL);
if (c.IIQ_AUTH_MODE === 'basic') log.warn('Using Basic auth to IdentityIQ. This is for local smoke tests only.');

const iiq = new IiqClient(c.IIQ_BASE_URL, createAuth(c), c.IIQ_TIMEOUT_MS);
const off = () => Promise.reject(new IiqError('UNEXPECTED', 'Diagnostics is not set up: the broker has no IIQ_DIAG_USER.'));
const diagnostics: DiagnosticsPort = c.IIQ_DIAG_USER
  ? new DiagnosticsClient(c.IIQ_BASE_URL, new BasicAuth(c.IIQ_DIAG_USER, c.IIQ_DIAG_PASSWORD!), c.IIQ_TIMEOUT_MS)
  : { findTransactions: off, getTaskError: off };

const app = createBrokerApp({
  ports: {
    getIdentity: (q) => iiq.getIdentity(q),
    resolveTargets: (q) => iiq.resolveTargets(q),
    searchEntitlements: (q) => iiq.searchEntitlements(q),
    listRoles: (q) => iiq.listRoles(q),
    getTaskResults: (q) => iiq.getTaskResults(q),
    findTransactions: (q) => diagnostics.findTransactions(q),
    getTaskError: (q) => diagnostics.getTaskError(q),
  },
  verifier: new TokenVerifier(c.OIDC_ISSUER, c.BROKER_AUDIENCE, keycloakKeys(c.OIDC_ISSUER)),
  actor: c.BROKER_ACTOR,
  log,
});
listen(app, c.BROKER_HOST, c.BROKER_PORT, log, 'broker');
