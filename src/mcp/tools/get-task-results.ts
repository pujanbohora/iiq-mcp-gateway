import { z } from 'zod';
import { TASK_STATUSES } from '../../iiq/iiq-port.js';
import { pageBody, paging, readOnly, run, searchText, type RegisterTool } from './shared.js';

export const getTaskResultsInput = z.object({
  nameContains: searchText.optional().describe('Text in the task result name'),
  status: z.enum(TASK_STATUSES).optional(),
  since: z.iso.datetime({ offset: true }).optional().describe('Only tasks completed after this ISO 8601 time'),
  ...paging,
});

/**
 * `get_task_results`: recent task results, newest first, from SCIM `GET /TaskResults`.
 * IIQ cannot filter by completion status, so that filter runs here over the newest results and says when it is partial.
 */
export const registerGetTaskResults: RegisterTool = (server, ctx) =>
  void server.registerTool(
    'get_task_results',
    {
      title: 'Get task results',
      description:
        'List recent IdentityIQ task results such as aggregations and refreshes, most recently completed first, with up to 5 messages each. ' +
        'A completionStatus of null means the task has not finished.',
      inputSchema: getTaskResultsInput,
      annotations: readOnly,
    },
    (q) =>
      run(ctx, 'get_task_results', async () => {
        const since = q.since === undefined ? undefined : new Date(q.since).toISOString();
        const page = await ctx.iiq.getTaskResults({ ...q, since });
        return {
          ...pageBody(page),
          ...(page.searchedNewest
            ? { note: `Only the newest ${page.searchedNewest} results were checked for this status. Narrow by name or date to see older ones.` }
            : {}),
        };
      }),
  );
