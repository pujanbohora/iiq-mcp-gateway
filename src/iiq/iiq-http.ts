import type { IiqAuth } from './iiq-auth.js';
import { IiqError } from './iiq-port.js';

export type Query = Record<string, string | number | undefined>;
/** `json` tells an API's own "not found" from the HTML page IIQ shows for a path that does not exist. */
export type Answer = { found: true; body: unknown } | { found: false; json: boolean };

/** Authenticated calls to IIQ. It can only send GET requests. */
export class IiqHttp {
  constructor(
    private readonly baseUrl: string,
    private readonly auth: IiqAuth,
    private readonly timeoutMs: number,
    private readonly accept: string,
  ) {}

  async get(path: string, query: Query = {}): Promise<Answer> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));

    let header = await this.auth.header();
    let res = await this.#send(url, header);
    if (res.status === 401 && this.auth.invalidate(header)) {
      await res.body?.cancel();
      header = await this.auth.header();
      res = await this.#send(url, header);
    }
    if (res.ok) {
      try {
        return { found: true, body: await res.json() };
      } catch {
        throw new IiqError('UNEXPECTED', 'IdentityIQ returned a response that is not valid JSON.', res.status);
      }
    }
    await res.body?.cancel();
    if (res.status === 404) return { found: false, json: /json/i.test(res.headers.get('content-type') ?? '') };
    if (res.status === 401 || res.status === 403) {
      // IIQ answers 401 both for a bad login and for a missing right.
      throw new IiqError('REFUSED', 'IdentityIQ refused the request: the service account login failed or it lacks the needed right.', res.status);
    }
    if (res.status === 400) throw new IiqError('BAD_REQUEST', 'IdentityIQ rejected the search.', 400);
    throw new IiqError('UNEXPECTED', `IdentityIQ answered with HTTP ${res.status}.`, res.status);
  }

  async #send(url: URL, authorization: string): Promise<Response> {
    try {
      return await fetch(url, {
        headers: { authorization, accept: this.accept },
        redirect: 'error', // never follow a redirect with credentials attached
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'TimeoutError') {
        throw new IiqError('TIMEOUT', `IdentityIQ did not answer within ${this.timeoutMs} ms.`);
      }
      throw new IiqError('UNREACHABLE', 'Could not reach IdentityIQ. Is its container running?');
    }
  }
}
