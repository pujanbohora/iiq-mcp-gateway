import type { IiqAuth } from './iiq-auth.js';
import { IiqHttp, type Query } from './iiq-http.js';
import { IiqError, type IiqPort, type Page } from './iiq-port.js';
import { toEntitlement, toIdentity, toRole, toTaskResult } from './projections.js';
import { buildFilter } from './scim-filter.js';
import { SCIM, TASK_STATUS_WINDOW, USER_ATTRIBUTES } from './version-profile.js';

/** Direct SCIM client. It can only send GET requests. */
export class IiqClient implements IiqPort {
  readonly #http: IiqHttp;

  constructor(baseUrl: string, auth: IiqAuth, timeoutMs: number) {
    this.#http = new IiqHttp(baseUrl + SCIM.basePath, auth, timeoutMs, 'application/scim+json');
  }

  async getIdentity(by: { userName: string } | { id: string }) {
    if ('id' in by) {
      const answer = await this.#http.get(`/Users/${encodeURIComponent(by.id)}`, { attributes: USER_ATTRIBUTES });
      return answer.found ? toIdentity(answer.body) : null;
    }
    const page = await this.#list('/Users', toIdentity, {
      filter: buildFilter(['userName', 'eq', by.userName]),
      attributes: USER_ATTRIBUTES,
      count: 1,
    });
    return page.items[0] ?? null;
  }

  searchEntitlements(q: Parameters<IiqPort['searchEntitlements']>[0]) {
    return this.#list('/Entitlements', toEntitlement, {
      filter: buildFilter(
        ['displayableName', 'co', q.nameContains],
        ['application.displayName', 'eq', q.application],
        ['attribute', 'eq', q.attribute],
        ['requestable', 'eq', q.requestable],
      ),
      startIndex: q.startIndex,
      count: q.limit,
    });
  }

  listRoles(q: Parameters<IiqPort['listRoles']>[0]) {
    return this.#list('/Roles', toRole, {
      filter: buildFilter(
        ['displayableName', 'co', q.nameContains],
        ['type.name', 'eq', q.type],
        ['active', 'eq', q.active],
      ),
      startIndex: q.startIndex,
      count: q.limit,
    });
  }

  async getTaskResults(q: Parameters<IiqPort['getTaskResults']>[0]) {
    const base = {
      filter: buildFilter(['name', 'co', q.nameContains], ['completed', 'gt', q.since]),
      sortBy: 'completed',
      sortOrder: 'descending',
    };
    if (!q.status) {
      return this.#list('/TaskResults', toTaskResult, { ...base, startIndex: q.startIndex, count: q.limit });
    }
    const newest = await this.#list('/TaskResults', toTaskResult, { ...base, startIndex: 1, count: TASK_STATUS_WINDOW });
    const matches = newest.items.filter((t) => t.completionStatus === q.status);
    return {
      total: matches.length,
      startIndex: q.startIndex,
      items: matches.slice(q.startIndex - 1, q.startIndex - 1 + q.limit),
      ...(newest.total > newest.items.length ? { searchedNewest: newest.items.length } : {}),
    };
  }

  async #list<T>(path: string, project: (raw: unknown) => T, query: Query): Promise<Page<T>> {
    const answer = await this.#http.get(path, query);
    const body = (answer.found ? answer.body : null) as { totalResults?: unknown; startIndex?: unknown; Resources?: unknown } | null;
    if (!body || typeof body.totalResults !== 'number') {
      throw new IiqError('UNEXPECTED', 'IdentityIQ returned something that is not a SCIM list.');
    }
    const resources = Array.isArray(body.Resources) ? body.Resources : [];
    return {
      total: body.totalResults,
      startIndex: typeof body.startIndex === 'number' ? body.startIndex : 1,
      items: resources.map(project),
    };
  }
}
