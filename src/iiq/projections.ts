/**
 * Allowlisted output. Each function names every field it returns, so anything else IIQ sends is dropped.
 * Text is untrusted data from connected systems; it is type-checked and shortened.
 */
import type { Entitlement, IdentityCube, RoleSummary, TaskError, TaskProblems, TaskResultSummary, TransactionPage } from './iiq-port.js';
import { SCIM } from './version-profile.js';

export const MAX_ENTITLEMENTS = 50;
export const MAX_MESSAGES = 5;
const MAX_TEXT = 300;
const MAX_MESSAGE = 600;
const MAX_ERROR = 1100;
const MAX_STACK = 6100;
const MAX_ITEMS = 50;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
const num = (v: unknown) => (typeof v === 'number' ? v : null);
const text = (v: unknown, max = MAX_TEXT): string | null =>
  typeof v !== 'string' ? null : v.length > max ? `${v.slice(0, max)}…` : v;
const texts = (v: unknown, max?: number) => list(v).flatMap((x) => text(x, max) ?? []);
const names = (v: unknown) => list(v).flatMap((x) => text(obj(x)['displayName']) ?? []);
const id = (o: Obj) => text(o['id']) ?? '';

export function toIdentity(raw: unknown): IdentityCube {
  const u = obj(raw);
  const ext = obj(u[SCIM.userExt]);
  const manager = obj(obj(u[SCIM.enterpriseExt])['manager']);
  const emails = list(u['emails']).map(obj);
  const entitlements = list(ext['entitlements']);
  return {
    id: id(u),
    userName: text(u['userName']),
    displayName: text(u['displayName']),
    active: bool(u['active']),
    email: text((emails.find((e) => e['primary'] === true) ?? emails[0])?.['value']),
    manager: manager['value'] ? { id: text(manager['value']), displayName: text(manager['displayName']) } : null,
    department: text(ext['department']),
    riskScore: num(ext['riskScore']),
    lastRefresh: text(ext['lastRefresh']),
    capabilities: texts(ext['capabilities']),
    roles: list(ext['roles']).map(obj).map((r) => ({
      name: text(r['display']),
      type: text(r['type']),
      acquired: text(r['acquired']),
    })),
    // IIQ puts the attribute name in `value` and the entitlement itself in `display`.
    entitlements: entitlements.slice(0, MAX_ENTITLEMENTS).map(obj).map((e) => ({
      application: text(e['application']),
      account: text(e['accountName']),
      attribute: text(e['value']),
      value: text(e['display']),
    })),
    entitlementsTotal: entitlements.length,
  };
}

export function toEntitlement(raw: unknown): Entitlement {
  const e = obj(raw);
  return {
    id: id(e),
    displayableName: text(e['displayableName']),
    value: text(e['value']),
    attribute: text(e['attribute']),
    type: text(e['type']),
    application: text(obj(e['application'])['displayName']),
    owner: text(obj(e['owner'])['displayName']),
    requestable: bool(e['requestable']),
  };
}

export function toRole(raw: unknown): RoleSummary {
  const r = obj(raw);
  return {
    id: id(r),
    name: text(r['name']),
    displayableName: text(r['displayableName']),
    type: text(obj(r['type'])['name']),
    active: bool(r['active']),
    owner: text(obj(r['owner'])['displayName']),
    inheritance: names(r['inheritance']),
    requirements: names(r['requirements']),
    permits: names(r['permits']),
  };
}

export function toTaskResult(raw: unknown): TaskResultSummary {
  const t = obj(raw);
  const messages = texts(t['messages'], MAX_MESSAGE);
  return {
    id: id(t),
    name: text(t['name']),
    type: text(t['type']),
    completionStatus: text(t['completionStatus']),
    launched: text(t['launched']),
    completed: text(t['completed']),
    launcher: text(t['launcher']),
    messages: messages.slice(0, MAX_MESSAGES),
    messagesTotal: messages.length,
  };
}

export function toTransactionPage(raw: unknown): TransactionPage {
  const page = obj(raw);
  const items = list(page['items']).slice(0, MAX_ITEMS).map(obj);
  return {
    total: num(page['total']) ?? items.length,
    incomplete: page['incomplete'] === true,
    items: items.map((t) => {
      const retry = obj(t['retry']);
      return {
        id: id(t),
        created: text(t['created']),
        status: text(t['status']),
        type: text(t['type']),
        operation: text(t['operation']),
        source: text(t['source']),
        application: text(t['application']),
        integration: text(t['integration']),
        identityName: text(t['identityName']),
        account: text(t['account']),
        retry: { scheduled: bool(retry['scheduled']), count: num(retry['count']), timedOut: bool(retry['timedOut']) },
        changes: list(t['changes']).slice(0, MAX_ITEMS).map(obj).map((c) => ({ name: text(c['name']), op: text(c['op']) })),
        errors: texts(t['errors'], MAX_ERROR),
      };
    }),
  };
}

const toTaskProblems = (t: Obj): TaskProblems => ({
  name: text(t['name']),
  status: text(t['status']),
  errors: texts(t['errors'], MAX_ERROR),
  warnings: texts(t['warnings'], MAX_ERROR),
});

export function toTaskError(raw: unknown): TaskError {
  const t = obj(raw);
  return {
    id: id(t),
    ...toTaskProblems(t),
    definition: text(t['definition']),
    launched: text(t['launched']),
    completed: text(t['completed']),
    launcher: text(t['launcher']),
    host: text(t['host']),
    stackTrace: text(t['stackTrace'], MAX_STACK),
    partitionProblems: list(t['partitionProblems']).slice(0, MAX_ITEMS).map(obj).map(toTaskProblems),
  };
}
