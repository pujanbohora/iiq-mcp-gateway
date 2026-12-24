import type { IiqAuth } from './iiq-auth.js';
import { IiqHttp } from './iiq-http.js';
import { IiqError, type DiagnosticsPort } from './iiq-port.js';
import { toTaskError, toTransactionPage } from './projections.js';
import { PLUGIN_BASE_PATH } from './version-profile.js';

const notInstalled = () => new IiqError('UNEXPECTED', 'The Agent Diagnostics plugin is not installed or not enabled in IdentityIQ.', 404);

/** Calls the Agent Diagnostics plugin with its own service account. */
export class DiagnosticsClient implements DiagnosticsPort {
  readonly #http: IiqHttp;

  constructor(baseUrl: string, auth: IiqAuth, timeoutMs: number) {
    this.#http = new IiqHttp(baseUrl + PLUGIN_BASE_PATH, auth, timeoutMs, 'application/json');
  }

  /** Searches transactions. The plugin applies the filters and the limit. */
  async findTransactions(q: Parameters<DiagnosticsPort['findTransactions']>[0]) {
    const answer = await this.#http.get('/provisioning-transactions', { ...q });
    if (!answer.found) throw notInstalled();
    return toTransactionPage(answer.body);
  }

  /** Returns null when the task result does not exist, and throws when the plugin itself is missing. */
  async getTaskError(taskResultId: string) {
    const answer = await this.#http.get(`/task-errors/${encodeURIComponent(taskResultId)}`);
    if (answer.found) return toTaskError(answer.body);
    if (!answer.json) throw notInstalled();
    return null;
  }
}
