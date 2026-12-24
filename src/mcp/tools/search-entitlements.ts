import { z } from 'zod';
import { pageBody, paging, readOnly, run, searchText, type RegisterTool } from './shared.js';

export const searchEntitlementsInput = z.object({
  nameContains: searchText.optional().describe('Text in the entitlement display name'),
  application: searchText.optional().describe('Exact application name'),
  attribute: searchText.optional().describe('Exact account attribute, such as memberOf'),
  requestable: z.boolean().optional(),
  ...paging,
});

/**
 * `search_entitlements`: a page of the entitlement catalog, from SCIM `GET /Entitlements`.
 * Conditions are combined with "and". With none, it lists the whole catalog.
 */
export const registerSearchEntitlements: RegisterTool = (server, ctx) =>
  void server.registerTool(
    'search_entitlements',
    {
      title: 'Search entitlements',
      description: 'Search the IdentityIQ entitlement catalog by name, application, attribute or whether it can be requested.',
      inputSchema: searchEntitlementsInput,
      annotations: readOnly,
    },
    (q) => run(ctx, 'search_entitlements', async () => pageBody(await ctx.iiq.searchEntitlements(q))),
  );
