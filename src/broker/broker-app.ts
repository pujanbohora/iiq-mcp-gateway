import express, { type Express } from 'express';
import type { Logger } from '../logger.js';
import { IiqError } from '../iiq/iiq-port.js';
import { bearerToken, TokenError, type TokenVerifier, type VerifiedToken } from '../security/tokens.js';
import { OPERATIONS, type Ports } from './operations.js';

const MAX_LIFETIME_S = 60;

/**
 * The only part that can reach IIQ. It trusts nothing the gateway says about the user:
 * every call needs a fresh Keycloak token made for the broker, naming both the user and the gateway.
 */
export function createBrokerApp(o: { ports: Ports; verifier: TokenVerifier; actor: string; log: Logger }): Express {
  const app = express();
  app.disable('x-powered-by');
  app.get('/healthz', (_req, res) => void res.json({ status: 'ok' }));

  app.post('/v1/:operation', async (req, res) => {
    const refuse = (status: number, code: string, message: string) => void res.status(status).json({ error: { code, message } });
    const correlationId = /^[0-9a-f-]{36}$/.exec(req.get('x-correlation-id') ?? '')?.[0];
    let who: VerifiedToken;
    try {
      const token = bearerToken(req.headers.authorization);
      if (!token) return refuse(401, 'REFUSED', 'The broker needs a token.');
      who = await o.verifier.verify(token);
    } catch (e) {
      o.log.warn('broker refused a token', { correlationId, problem: e instanceof TokenError ? e.problem : 'INTERNAL' });
      return refuse(401, 'REFUSED', 'The broker rejected the token.');
    }
    if (who.actor !== o.actor || who.client !== o.actor || who.expiresAt - who.issuedAt > MAX_LIFETIME_S) {
      o.log.warn('broker refused a token', { correlationId, problem: 'NOT_DELEGATED' });
      return refuse(403, 'REFUSED', 'The broker accepts only short-lived tokens delegated to the gateway.');
    }
    const operation = OPERATIONS.get(req.params.operation);
    if (!operation) return refuse(404, 'BAD_REQUEST', 'Unknown operation.');
    if (!operation.scopes.some((s) => who.scopes.has(s))) return refuse(403, 'REFUSED', 'The token does not allow this operation.');

    // The body is read only now, so callers without a valid token cannot make the broker parse anything.
    express.json({ limit: '32kb' })(req, res, async (bad?: unknown) => {
      if (bad) return refuse(400, 'BAD_REQUEST', 'The request is not valid JSON.');
      try {
        const done = await operation.call(o.ports, (req.body as { args?: unknown } | undefined)?.args);
        if (!done.ok) return refuse(400, 'BAD_REQUEST', 'The broker rejected the arguments.');
        o.log.info('broker call', { correlationId, operation: req.params.operation, sub: who.sub, act: who.actor });
        res.json({ result: done.result ?? null });
      } catch (e) {
        const known = e instanceof IiqError;
        o.log.warn('broker call failed', { correlationId, operation: req.params.operation, code: known ? e.code : 'INTERNAL', ...(known ? {} : { detail: String(e) }) });
        refuse(502, known ? e.code : 'UNEXPECTED', known ? e.message : 'The broker hit an internal error.');
      }
    });
  });
  return app;
}
