import { TokenVerifier, type VerifiedToken } from './tokens.js';

const OAUTH = 'urn:ietf:params:oauth:';

export interface Delegated {
  token: string;
  actor: string;
}

/**
 * RFC 8693 token exchange. The user's token goes in as the subject and the gateway's own token as the actor.
 * What comes back lives about 60 seconds, is meant for the broker only, and names both parties.
 */
export class TokenExchanger {
  #own: { token: string; renewAt: number } | undefined;

  constructor(
    private readonly o: { issuer: string; clientId: string; clientSecret: string; timeoutMs: number },
    private readonly verifier: TokenVerifier,
  ) {}

  async exchange(userToken: string, user: VerifiedToken, scope: string): Promise<Delegated> {
    const token = await this.#request({
      grant_type: `${OAUTH}grant-type:token-exchange`,
      subject_token: userToken,
      subject_token_type: `${OAUTH}token-type:access_token`,
      actor_token: await this.#ownToken(),
      actor_token_type: `${OAUTH}token-type:access_token`,
      scope,
    });
    const got = await this.verifier.verify(token);
    // Keycloak takes the new token's scopes from the gateway's settings, not from the user's token, so check for widening here.
    const exact = got.scopes.size === 1 && got.scopes.has(scope) && user.scopes.has(scope);
    if (!exact || got.sub !== user.sub || got.actor !== this.o.clientId) throw new Error('The exchanged token does not match the request');
    return { token, actor: got.actor };
  }

  async #ownToken(): Promise<string> {
    if (this.#own && Date.now() < this.#own.renewAt) return this.#own.token;
    const token = await this.#request({ grant_type: 'client_credentials' });
    this.#own = { token, renewAt: Date.now() + 30_000 };
    return token;
  }

  async #request(form: Record<string, string>): Promise<string> {
    const res = await fetch(`${this.o.issuer}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ ...form, client_id: this.o.clientId, client_secret: this.o.clientSecret }),
      redirect: 'error',
      signal: AbortSignal.timeout(this.o.timeoutMs),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown };
    if (!res.ok || typeof body.access_token !== 'string') {
      this.#own = undefined; // a restarted Keycloak may no longer accept the cached token
      throw new Error(`Token endpoint answered ${res.status} ${typeof body.error === 'string' ? body.error.slice(0, 60) : ''}`.trim());
    }
    return body.access_token;
  }
}
