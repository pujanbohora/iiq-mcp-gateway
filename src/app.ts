import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createMcpServer } from './mcp/server.js';
import type { ToolContext } from './mcp/tools/shared.js';

export function createApp(ctx: ToolContext) {
  // Also rejects non-local Host and Origin headers (DNS rebinding).
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  app.disable('x-powered-by');
  app.get('/healthz', (_req, res) => void res.json({ status: 'ok' }));

  // Phase 3 inserts authenticate -> policy -> token exchange -> audit here, before the MCP handler.
  const mcp = createMcpHandler(() => createMcpServer(ctx));
  const node = toNodeHandler(mcp);
  app.all('/mcp', (req, res) => void node(req, res, req.body));

  return { app, close: () => mcp.close() };
}
