import { z } from 'zod';
import { readOnly, run, searchText, type RegisterTool } from './shared.js';

export const getIdentityCubeInput = z
  .object({
    userName: searchText.optional().describe('Exact identity name'),
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('Internal IIQ id'),
  })
  .refine((a) => (a.userName === undefined) !== (a.id === undefined), 'Give either userName or id, not both');

/**
 * `get_identity_cube`: one identity, from SCIM `GET /Users`.
 * Exactly one of `userName` or `id` is required. Returns `{ found, identity }`; an unknown identity is not an error.
 */
export const registerGetIdentityCube: RegisterTool = (server, ctx) =>
  void server.registerTool(
    'get_identity_cube',
    {
      title: 'Get identity cube',
      description:
        'Look up one IdentityIQ identity by exact userName or by internal id. Returns status, manager, department, ' +
        'risk score, capabilities, roles and up to 50 entitlements. In IIQ, userName is the identity name, which may be a full name.',
      inputSchema: getIdentityCubeInput,
      annotations: readOnly,
    },
    ({ userName, id }) =>
      run(ctx, 'get_identity_cube', async () => {
        const identity = await ctx.iiq.getIdentity(id !== undefined ? { id } : { userName: userName! });
        return identity ? { found: true, identity } : { found: false };
      }),
  );
