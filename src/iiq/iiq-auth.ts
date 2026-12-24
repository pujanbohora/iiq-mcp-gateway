import type { BrokerConfig } from '../config.js';
import { IiqError } from './iiq-port.js';
import { SCIM } from './version-profile.js';

export interface IiqAuth {
  /** Value for the Authorization header. */
  header(): Promise<string>;
  /** Drops the credential IIQ just rejected. Returns true when a retry could succeed. */
  invalidate(rejectedHeader: string): boolean;
}

const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const RENEW_EARLY_MS = 60_000;

/** OAuth client_credentials. The token is kept in memory only and shared by concurrent calls. */
export class OAuthClientCredentials implements IiqAuth {
  #current: { header: string; renewAt: number } | undefined;
  #pending: Promise<string> | undefined;

  constructor(
    private readonly baseUrl: string,
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly timeoutMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async header(): Promise<string> {
    if (this.#current && this.now() < this.#current.renewAt) return this.#current.header;
    this.#pending ??= this.#fetchToken().finally(() => (this.#pending = undefined));
    return this.#pending;
  }

  invalidate(rejectedHeader: string): boolean {
    if (this.#current?.header === rejectedHeader) this.#current = undefined;
    return true;
  }

  async #fetchToken(): Promise<string> {
    let res: Response;
    let body: { access_token?: unknown; expires_in?: unknown };
    try {
      res = await fetch(this.baseUrl + SCIM.tokenPath, {
        method: 'POST',
        headers: { authorization: basic(this.clientId, this.clientSecret), accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      body = res.ok ? ((await res.json()) as typeof body) : {};
    } catch {
      throw new IiqError('UNREACHABLE', 'Could not get an access token: the IdentityIQ token endpoint did not answer correctly.');
    }
    if (!res.ok || typeof body.access_token !== 'string') {
      throw new IiqError('REFUSED', 'IdentityIQ refused the OAuth client. Check its ID, secret and proxy user.', res.status);
    }
    const lifetimeMs = (typeof body.expires_in === 'number' ? body.expires_in : 0) * 1000;
    // Very short tokens would never be "early enough", so renew those at half-life.
    const renewAt = this.now() + Math.max(lifetimeMs - RENEW_EARLY_MS, lifetimeMs / 2);
    this.#current = { header: `Bearer ${body.access_token}`, renewAt };
    return this.#current.header;
  }
}

/** For the diagnostics plugin, because IIQ 8.0 accepts no OAuth token there, and as the local fallback for SCIM. */
export class BasicAuth implements IiqAuth {
  readonly #header: string;
  constructor(user: string, password: string) {
    this.#header = basic(user, password);
  }
  async header(): Promise<string> {
    return this.#header;
  }
  invalidate(): boolean {
    return false;
  }
}

export function createAuth(c: BrokerConfig): IiqAuth {
  return c.IIQ_AUTH_MODE === 'basic'
    ? new BasicAuth(c.IIQ_BASIC_USER!, c.IIQ_BASIC_PASSWORD!)
    : new OAuthClientCredentials(c.IIQ_BASE_URL, c.IIQ_OAUTH_CLIENT_ID!, c.IIQ_OAUTH_CLIENT_SECRET!, c.IIQ_TIMEOUT_MS);
}
