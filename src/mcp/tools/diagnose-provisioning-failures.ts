import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { TRANSACTION_STATUSES, type DiagnosticsPort, type ProvisioningTransaction } from '../../iiq/iiq-port.js';
import { readOnly, run, searchText, type ToolContext } from './shared.js';

/** Counts transactions that share an application and first error, most frequent first. */
function groupByCause(items: ProvisioningTransaction[]) {
  const groups = new Map<string, { application: string | null; error: string; count: number }>();
  for (const t of items) {
    const error = t.errors[0];
    if (error === undefined) continue;
    const key = JSON.stringify([t.application, error]);
    const group = groups.get(key) ?? { application: t.application, error, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/**
 * `diagnose_provisioning_failures`: recent provisioning transactions from the plugin, plus a count per cause.
 * `causes` covers only the returned items. Attribute values are dropped by the plugin and again by the projection.
 */
export const registerDiagnoseProvisioningFailures = (server: McpServer, diagnostics: DiagnosticsPort, ctx: ToolContext) =>
  void server.registerTool(
    'diagnose_provisioning_failures',
    {
      title: 'Diagnose provisioning failures',
      description:
        'List recent IdentityIQ provisioning transactions, newest first, with their error messages, and group them by cause. ' +
        'Shows which attributes were being changed but never their values. Defaults to failed transactions.',
      inputSchema: z.object({
        status: z
          .enum(TRANSACTION_STATUSES)
          .default('Failed')
          .describe('Retry means pending with a retry scheduled. Committed means IdentityIQ recorded success.'),
        identityName: searchText.optional().describe('Exact identity name'),
        application: searchText.optional().describe('Exact application name'),
        since: z.iso.datetime({ offset: true }).optional().describe('Only transactions created after this ISO 8601 time'),
        limit: z.number().int().min(1).max(50).default(10).describe('Most transactions to return (1-50)'),
      }),
      annotations: readOnly,
    },
    (q) =>
      run(ctx, 'diagnose_provisioning_failures', async () => {
        const since = q.since === undefined ? undefined : new Date(q.since).toISOString();
        const page = await diagnostics.findTransactions({ ...q, since });
        const notes = [
          ...(page.incomplete ? ['Older pending transactions were not checked for a retry. Narrow the search to see them.'] : []),
          ...(q.status === 'Committed' ? ['By default IdentityIQ records only failures, so successful changes may be missing.'] : []),
        ];
        return {
          total: page.total,
          returned: page.items.length,
          causes: groupByCause(page.items),
          items: page.items,
          ...(notes.length ? { notes } : {}),
        };
      }),
  );
