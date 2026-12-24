/**
 * Everything that may differ between IIQ versions lives here.
 * Checked against IdentityIQ 8.0 only. Other versions need their own check (npm run smoke:1).
 */
export const SCIM = {
  tokenPath: '/oauth2/token',
  basePath: '/scim/v2',
  userExt: 'urn:ietf:params:scim:schemas:sailpoint:1.0:User',
  enterpriseExt: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
} as const;

const sp = (name: string) => `${SCIM.userExt}:${name}`;

/** IIQ returns `entitlements` and `roles` only when they are asked for by name. */
export const USER_ATTRIBUTES = [
  'userName',
  'displayName',
  'active',
  'emails',
  sp('department'),
  sp('riskScore'),
  sp('lastRefresh'),
  sp('capabilities'),
  sp('roles'),
  sp('entitlements'),
  `${SCIM.enterpriseExt}:manager`,
].join(',');

/** Capabilities assigned to the identity. */
export const TARGET_ATTRIBUTES = ['userName', sp('capabilities')].join(',');

/** IIQ 8.0 rejects a filter on completionStatus, so status is matched in the gateway over this many results. */
export const TASK_STATUS_WINDOW = 200;

export const PLUGIN_BASE_PATH = '/plugin/rest/agent-diagnostics';
