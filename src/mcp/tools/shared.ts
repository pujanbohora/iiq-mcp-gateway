import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Logger } from '../../logger.js';
import { IiqError, type DiagnosticsPort, type IiqPort, type Page } from '../../iiq/iiq-port.js';

export interface ToolContext {
  iiq: IiqPort;
  diagnostics: DiagnosticsPort;
  /** Joins log lines, audit entries and broker calls that belong together. */
  correlationId?: string | undefined;
  /** Called once per tool call, before the answer is sent. */
  onResult?: ((outcome: string, ms: number) => Promise<void>) | undefined;
  log: Logger;
}
export type RegisterTool = (server: McpServer, ctx: ToolContext) => void;

/** Free text used in a search: 1 to 200 characters after trimming, without control characters. */
export const searchText = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\u0000-\u001f\u007f]*$/, 'must not contain control characters');

/** Page inputs shared by the list tools. */
export const paging = {
  limit: z.number().int().min(1).max(50).default(10).describe('Results per page (1-50)'),
  startIndex: z.number().int().min(1).max(100_000).default(1).describe('1-based position of the first result'),
};

/** MCP hints for clients. They are not a security control; IIQ rights are. */
export const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Adds counts and, when there is more, the start of the next page. */
export const pageBody = <T>(p: Page<T>) => {
  const next = p.startIndex + p.items.length;
  return {
    total: p.total,
    startIndex: p.startIndex,
    returned: p.items.length,
    ...(p.items.length > 0 && next <= p.total ? { nextStartIndex: next } : {}),
    items: p.items,
  };
};

/** Runs a tool, logs the outcome without arguments or data, and turns failures into safe messages. */
export async function run(ctx: ToolContext, tool: string, work: () => Promise<unknown>) {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  try {
    const result = await work();
    ctx.log.info('tool finished', { tool, correlationId: ctx.correlationId, outcome: 'ok', ms: ms() });
    await ctx.onResult?.('OK', ms());
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  } catch (e) {
    const known = e instanceof IiqError;
    ctx.log.warn('tool finished', {
      tool,
      correlationId: ctx.correlationId,
      outcome: 'error',
      ms: ms(),
      code: known ? e.code : 'INTERNAL',
      ...(known ? { status: e.status } : { detail: e instanceof Error ? e.message : String(e) }),
    });
    await ctx.onResult?.(known ? e.code : 'INTERNAL', ms());
    const error = known ? { code: e.code, message: e.message } : { code: 'INTERNAL', message: 'The gateway hit an internal error.' };
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error }) }] };
  }
}
