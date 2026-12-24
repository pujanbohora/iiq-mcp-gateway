import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { BrokerClient } from '../broker/broker-client.js';
import type { Ports } from '../broker/operations.js';
import type { Logger } from '../logger.js';
import { TOOL_INPUTS } from '../mcp/server.js';
import type { ToolContext } from '../mcp/tools/shared.js';
import { sanitizeArgs, type AuditEvent, type AuditLog } from './audit-log.js';
import type { PolicyEngine, Verdict } from './policy-engine.js';
import type { Delegated, TokenExchanger } from './token-exchange.js';
import { bearerToken, TokenError, type TokenVerifier, type VerifiedToken } from './tokens.js';

export interface GuardOptions {
  resource: string;
  issuer: string;
  /** The gateway's own OAuth client, which users must allow to act for them. */
  clientId: string;
  brokerUrl: string;
  timeoutMs: number;
  verifier: TokenVerifier;
  exchanger: Pick<TokenExchanger, 'exchange'>;
  policy: PolicyEngine;
  audit: Pick<AuditLog, 'append'>;
  log: Logger;
}

const NO_USER = { human_sub: null, human_username: null, agent_client: null, agent_act: null, actor_source: null } as const;

/** Login, policy, token exchange and audit for /mcp. Each request passes through here before any MCP code runs. */
export class Guard {
  readonly metadataPath: string;
  readonly #metadataUrl: string;
  readonly #delegation: string;

  constructor(private readonly o: GuardOptions) {
    const url = new URL(o.resource);
    this.metadataPath = `/.well-known/oauth-protected-resource${url.pathname}`;
    this.#metadataUrl = url.origin + this.metadataPath;
    this.#delegation = `delegation:client:${o.clientId}`;
  }

  /** RFC 9728: tells a client where to log in and which scopes exist. */
  metadata: RequestHandler = (_req, res) =>
    void res.json({
      resource: this.o.resource,
      authorization_servers: [this.o.issuer],
      scopes_supported: ['iiq:read', 'iiq:diagnostics', 'iiq:privileged-audit', this.#delegation],
      bearer_methods_supported: ['header'],
      resource_name: 'IdentityIQ MCP Gateway',
    });

  handle: RequestHandler = async (req, res, next) => {
    const correlationId = randomUUID();
    res.set('x-correlation-id', correlationId);
    try {
      const token = bearerToken(req.headers.authorization);
      if (!token) return this.#unauthorized(res, false);
      let user: VerifiedToken;
      try {
        user = await this.o.verifier.verify(token);
      } catch (e) {
        if (!(e instanceof TokenError)) throw e;
        await this.#record({ event: 'AUTH_FAILURE', correlation_id: correlationId, ...NO_USER, tool_name: null, sanitized_args: null, policy_decision: 'DENY', denial_reason: `TOKEN_${e.problem}` });
        if (e.problem === 'KEYS_UNAVAILABLE') return void rpcError(req, res, 503, 'The login service is not available.');
        return this.#unauthorized(res, true);
      }
      if (req.method === 'POST') {
        const body: unknown = req.body;
        // One parsed object only. Batches and unparsed bodies would reach the MCP code without a policy decision.
        if (body === null || typeof body !== 'object' || Array.isArray(body)) return void rpcError(req, res, 400, 'Send one JSON-RPC message as application/json.');
        if ((body as { method?: unknown }).method === 'tools/call') return await this.#toolCall(req, res, next, token, user, correlationId);
      }
      attach(req, this.#noAccess());
      next();
    } catch (e) {
      this.o.log.error('request failed closed', { correlationId, detail: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) rpcError(req, res, 503, 'The gateway could not process the request safely.');
    }
  };

  async #toolCall(req: Request, res: Response, next: () => void, token: string, user: VerifiedToken, correlationId: string): Promise<void> {
    const { policy, log } = this.o;
    const params = (req.body as { params?: { name?: unknown; arguments?: unknown } }).params;
    const tool = typeof params?.name === 'string' ? params.name : '';
    let args = params?.arguments ?? {};
    const base = {
      correlation_id: correlationId,
      human_sub: user.sub,
      human_username: user.username,
      agent_client: user.client,
      agent_act: user.mayAct,
      actor_source: user.mayAct ? ('may_act' as const) : null,
      tool_name: tool.slice(0, 100),
    };
    const deny = async (verdict: Extract<Verdict, { allow: false }>, send: () => void, extra: Partial<AuditEvent> = {}) => {
      await this.#record({ event: 'DECISION', ...base, sanitized_args: sanitizeArgs(args), policy_decision: 'DENY', denial_reason: verdict.reason, ...extra });
      send();
    };
    const forbid = (verdict: Extract<Verdict, { allow: false }>, extra?: Partial<AuditEvent>) =>
      deny(verdict, () => this.#forbidden(req, res, user, verdict.needScope), extra);

    const stage1 = policy.checkTool(tool, user.scopes);
    if (!stage1.allow) return forbid(stage1);
    if (user.mayAct !== this.o.clientId) return forbid({ allow: false, reason: 'NO_DELEGATION', needScope: this.#delegation });

    const parsed = TOOL_INPUTS.get(tool)?.safeParse(args);
    if (!parsed?.success) {
      const why = parsed?.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ') ?? 'unknown tool';
      return deny({ allow: false, reason: 'INVALID_ARGUMENTS' }, () => rpcError(req, res, 200, `Invalid arguments: ${why}`, -32602));
    }
    args = parsed.data as object;
    (req.body as { params: { arguments: unknown } }).params.arguments = args;

    let delegated: Delegated;
    try {
      delegated = await this.o.exchanger.exchange(token, user, policy.scopeFor(tool)!);
    } catch (e) {
      log.warn('token exchange failed', { correlationId, detail: e instanceof Error ? e.message : String(e) });
      return deny({ allow: false, reason: 'EXCHANGE_FAILED' }, () => rpcError(req, res, 503, 'The gateway could not get permission to act for you. Log in again.'));
    }
    const actor = { agent_act: delegated.actor, actor_source: 'act' as const };
    const broker = new BrokerClient(this.o.brokerUrl, delegated.token, correlationId, this.o.timeoutMs);

    const { userName, identityName, id } = args as { userName?: string; identityName?: string; id?: string };
    const name = userName ?? identityName;
    if (TARGETED.has(tool) && (name ?? id) !== undefined) {
      let target;
      try {
        [target] = await broker.resolveTargets([name !== undefined ? { userName: name } : { id: id! }]);
      } catch {
        return deny({ allow: false, reason: 'TARGET_LOOKUP_FAILED' }, () => rpcError(req, res, 503, 'The gateway could not check this identity.'), actor);
      }
      const stage2 = policy.checkTarget(tool, target ?? { userName: name ?? '', capabilities: [] }, user.scopes);
      if (!stage2.allow) return forbid(stage2, actor);
    }

    // Nothing runs unless this entry is on disk.
    await this.#record({ event: 'DECISION', ...base, ...actor, sanitized_args: sanitizeArgs(args), policy_decision: 'ALLOW', denial_reason: null });
    attach(req, {
      iiq: broker,
      diagnostics: {
        getTaskError: broker.getTaskError,
        findTransactions: async (q) => this.#withoutPrivileged(tool, broker, user, await broker.findTransactions(q)),
      },
      log,
      correlationId,
      onResult: async (outcome, ms) => {
        try {
          await this.#record({ event: 'RESULT', ...base, ...actor, sanitized_args: null, policy_decision: null, denial_reason: null, outcome, duration_ms: ms });
        } catch (e) {
          log.error('could not record a result', { correlationId, detail: String(e) });
        }
      },
    });
    next();
  }

  /** Removes privileged identities from a list, so that leaving out the name is not a way around the policy. */
  async #withoutPrivileged(tool: string, broker: Ports, user: VerifiedToken, page: Awaited<ReturnType<Ports['findTransactions']>>) {
    const names = [...new Set(page.items.flatMap((t) => t.identityName ?? []))];
    const targets = await broker.resolveTargets(names.map((userName) => ({ userName })));
    const hidden = new Set(
      names.filter((userName, i) => !this.o.policy.checkTarget(tool, targets[i] ?? { userName, capabilities: [] }, user.scopes).allow),
    );
    const items = page.items.filter((t) => t.identityName === null || !hidden.has(t.identityName));
    return { ...page, items, total: page.total - (page.items.length - items.length) };
  }

  #record(event: Omit<AuditEvent, 'policy_hash'>) {
    return this.o.audit.append({ ...event, policy_hash: this.o.policy.hash });
  }

  #challenge(res: Response, scopes: string[], error?: string) {
    const parts = [`resource_metadata="${this.#metadataUrl}"`, `scope="${scopes.join(' ')}"`, ...(error ? [`error="${error}"`] : [])];
    res.set('WWW-Authenticate', `Bearer ${parts.join(', ')}`);
  }

  #unauthorized(res: Response, rejected: boolean) {
    this.#challenge(res, ['iiq:read', 'iiq:diagnostics', this.#delegation], rejected ? 'invalid_token' : undefined);
    res.status(401).json({ error: rejected ? 'invalid_token' : 'unauthorized', error_description: rejected ? 'The access token is not valid for this resource.' : 'Log in first.' });
  }

  #forbidden(req: Request, res: Response, user: VerifiedToken, needScope: string | undefined) {
    if (needScope) {
      const held = [...user.scopes].filter((s) => s.startsWith('iiq:'));
      this.#challenge(res, [...new Set([...held, this.#delegation, needScope])], 'insufficient_scope');
    }
    rpcError(req, res, 403, 'Access denied by policy.');
  }

  /** For messages that are not tool calls. Its tools cannot reach IIQ. */
  #noAccess(): ToolContext {
    const refuse = () => Promise.reject(new Error('This request has no approved tool call'));
    return {
      iiq: { getIdentity: refuse, searchEntitlements: refuse, listRoles: refuse, getTaskResults: refuse },
      diagnostics: { findTransactions: refuse, getTaskError: refuse },
      log: this.o.log,
    };
  }
}

/** Tools whose arguments can name one identity. */
const TARGETED = new Set(['get_identity_cube', 'diagnose_provisioning_failures']);

const contexts = new WeakMap<Request, ToolContext>();
const attach = (req: Request, ctx: ToolContext) => void contexts.set(req, ctx);
export const contextOf = (req: Request): ToolContext => {
  const ctx = contexts.get(req);
  if (!ctx) throw new Error('The request did not pass the guard');
  return ctx;
};

function rpcError(req: Request, res: Response, status: number, message: string, code = -32000) {
  const id: unknown = (req.body as { id?: unknown } | undefined)?.id;
  res.status(status).json({ jsonrpc: '2.0', id: typeof id === 'string' || typeof id === 'number' ? id : null, error: { code, message } });
}
