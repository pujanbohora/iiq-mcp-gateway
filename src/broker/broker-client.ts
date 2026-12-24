import { IIQ_ERROR_CODES, IiqError, type IiqErrorCode } from '../iiq/iiq-port.js';
import type { Ports } from './operations.js';

/** The gateway's view of IIQ for one tool call. It holds that call's delegated token and nothing else. */
export class BrokerClient implements Ports {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly correlationId: string,
    private readonly timeoutMs: number,
  ) {}

  resolveTargets: Ports['resolveTargets'] = (q) => this.#call('resolveTargets', q);
  getIdentity: Ports['getIdentity'] = (q) => this.#call('getIdentity', q);
  searchEntitlements: Ports['searchEntitlements'] = (q) => this.#call('searchEntitlements', q);
  listRoles: Ports['listRoles'] = (q) => this.#call('listRoles', q);
  getTaskResults: Ports['getTaskResults'] = (q) => this.#call('getTaskResults', q);
  findTransactions: Ports['findTransactions'] = (q) => this.#call('findTransactions', q);
  getTaskError: Ports['getTaskError'] = (q) => this.#call('getTaskError', q);

  async #call<T>(operation: string, args: unknown): Promise<T> {
    let status: number;
    let body: { result?: T; error?: { code?: unknown; message?: unknown } };
    try {
      const res = await fetch(`${this.url}/v1/${operation}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', 'x-correlation-id': this.correlationId },
        body: JSON.stringify({ args }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = res.status;
      body = (await res.json()) as typeof body;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'TimeoutError') throw new IiqError('TIMEOUT', 'The IIQ broker did not answer in time.');
      throw new IiqError('UNREACHABLE', 'Could not reach the IIQ broker. Is it running?');
    }
    if (status === 200 && body.result !== undefined) return body.result;
    const code = IIQ_ERROR_CODES.find((c): c is IiqErrorCode => c === body.error?.code) ?? 'UNEXPECTED';
    throw new IiqError(code, typeof body.error?.message === 'string' ? body.error.message : 'The IIQ broker sent an unexpected answer.', status);
  }
}
