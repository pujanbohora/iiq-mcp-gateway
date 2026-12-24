/** What the MCP tools need from IIQ. The broker implements it against IIQ, and the gateway against the broker. */
export interface Page<T> {
  /** Total matches in IIQ. */
  total: number;
  startIndex: number;
  items: T[];
}

export interface IdentityCube {
  id: string;
  userName: string | null;
  displayName: string | null;
  active: boolean | null;
  email: string | null;
  manager: { id: string | null; displayName: string | null } | null;
  department: string | null;
  riskScore: number | null;
  lastRefresh: string | null;
  capabilities: string[];
  roles: { name: string | null; type: string | null; acquired: string | null }[];
  entitlements: { application: string | null; account: string | null; attribute: string | null; value: string | null }[];
  entitlementsTotal: number;
}

export interface Entitlement {
  id: string;
  displayableName: string | null;
  value: string | null;
  attribute: string | null;
  type: string | null;
  application: string | null;
  owner: string | null;
  requestable: boolean | null;
}

export interface RoleSummary {
  id: string;
  name: string | null;
  displayableName: string | null;
  type: string | null;
  active: boolean | null;
  owner: string | null;
  inheritance: string[];
  requirements: string[];
  permits: string[];
}

export const TASK_STATUSES = ['Success', 'Warning', 'Error', 'Terminated', 'TempError'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface TaskResultSummary {
  id: string;
  name: string | null;
  type: string | null;
  /** null while the task is still running. */
  completionStatus: string | null;
  launched: string | null;
  completed: string | null;
  launcher: string | null;
  messages: string[];
  messagesTotal: number;
}

export interface TaskPage extends Page<TaskResultSummary> {
  /** Set when a status filter only looked at the newest results and older ones exist. */
  searchedNewest?: number;
}

export interface PageRequest {
  startIndex: number;
  limit: number;
}

export type IdentityRef = { userName: string } | { id: string };

/** Just enough about an identity to decide whether it is privileged. */
export interface Target {
  userName: string;
  capabilities: string[];
}

export interface TargetPort {
  /** Looks up each identity. The answer has the same order, with null where none exists. */
  resolveTargets(refs: IdentityRef[]): Promise<(Target | null)[]>;
}

export interface IiqPort {
  getIdentity(by: IdentityRef): Promise<IdentityCube | null>;
  searchEntitlements(
    q: PageRequest & {
      nameContains?: string | undefined;
      application?: string | undefined;
      attribute?: string | undefined;
      requestable?: boolean | undefined;
    },
  ): Promise<Page<Entitlement>>;
  listRoles(
    q: PageRequest & { nameContains?: string | undefined; type?: string | undefined; active?: boolean | undefined },
  ): Promise<Page<RoleSummary>>;
  getTaskResults(
    q: PageRequest & { nameContains?: string | undefined; status?: TaskStatus | undefined; since?: string | undefined },
  ): Promise<TaskPage>;
}

export const TRANSACTION_STATUSES = ['Failed', 'Retry', 'Pending', 'Committed'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export interface ProvisioningTransaction {
  id: string;
  created: string | null;
  status: string | null;
  type: string | null;
  operation: string | null;
  source: string | null;
  application: string | null;
  integration: string | null;
  identityName: string | null;
  account: string | null;
  retry: { scheduled: boolean | null; count: number | null; timedOut: boolean | null };
  /** Attribute names only. The plugin never sends their values. */
  changes: { name: string | null; op: string | null }[];
  errors: string[];
}

export interface TransactionPage {
  total: number;
  items: ProvisioningTransaction[];
  /** True when older pending transactions were not checked for a retry. */
  incomplete: boolean;
}

export interface TaskProblems {
  name: string | null;
  status: string | null;
  errors: string[];
  warnings: string[];
}

export interface TaskError extends TaskProblems {
  id: string;
  definition: string | null;
  launched: string | null;
  completed: string | null;
  launcher: string | null;
  host: string | null;
  /** null when IIQ did not store one. */
  stackTrace: string | null;
  partitionProblems: TaskProblems[];
}

export interface DiagnosticsPort {
  findTransactions(q: {
    status: TransactionStatus;
    identityName?: string | undefined;
    application?: string | undefined;
    since?: string | undefined;
    limit: number;
  }): Promise<TransactionPage>;
  getTaskError(taskResultId: string): Promise<TaskError | null>;
}

export const IIQ_ERROR_CODES = ['UNREACHABLE', 'TIMEOUT', 'REFUSED', 'BAD_REQUEST', 'UNEXPECTED'] as const;
export type IiqErrorCode = (typeof IIQ_ERROR_CODES)[number];

/** Safe to show to a client: the message never contains credentials or raw IIQ output. */
export class IiqError extends Error {
  constructor(
    readonly code: IiqErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'IiqError';
  }
}
