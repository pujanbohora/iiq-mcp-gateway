import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { DiagnosticsPort } from '../../iiq/iiq-port.js';
import { readOnly, run, type ToolContext } from './shared.js';

/**
 * `inspect_task_error`: why one task failed, from the plugin.
 * Returns `{ found, task }`; an unknown id is not an error. `stackTrace` is null when IIQ stored none.
 */
export const registerInspectTaskError = (server: McpServer, diagnostics: DiagnosticsPort, ctx: ToolContext) =>
  void server.registerTool(
    'inspect_task_error',
    {
      title: 'Inspect task error',
      description:
        'Explain why one IdentityIQ task failed: its errors, warnings, failed partitions, and stack trace if IdentityIQ stored one. ' +
        'Get the id from get_task_results.',
      inputSchema: z.object({
        taskResultId: z.string().regex(/^[A-Za-z0-9]{1,64}$/, 'must be an IdentityIQ id').describe('Task result id'),
      }),
      annotations: readOnly,
    },
    ({ taskResultId }) =>
      run(ctx, 'inspect_task_error', async () => {
        const task = await diagnostics.getTaskError(taskResultId);
        return task ? { found: true, task } : { found: false };
      }),
  );
