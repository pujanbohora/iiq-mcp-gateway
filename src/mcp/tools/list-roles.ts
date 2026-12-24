import { z } from 'zod';
import { pageBody, paging, readOnly, run, searchText, type RegisterTool } from './shared.js';

export const listRolesInput = z.object({
  nameContains: searchText.optional().describe('Text in the role display name'),
  type: searchText.optional().describe('Exact role type, such as business or it'),
  active: z.boolean().optional(),
  ...paging,
});

/** `list_roles`: a page of roles, from SCIM `GET /Roles`. Conditions are combined with "and". */
export const registerListRoles: RegisterTool = (server, ctx) =>
  void server.registerTool(
    'list_roles',
    {
      title: 'List roles',
      description: 'List IdentityIQ roles (business, IT and custom types) with their owner, inheritance, requirements and permits.',
      inputSchema: listRolesInput,
      annotations: readOnly,
    },
    (q) => run(ctx, 'list_roles', async () => pageBody(await ctx.iiq.listRoles(q))),
  );
