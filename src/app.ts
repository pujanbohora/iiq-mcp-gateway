import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { Request } from 'express';
import { createMcpServer } from './mcp/server.js';
import type { ToolContext } from './mcp/tools/shared.js';
import { contextOf, type Guard } from './security/guard.js';

function serve(contextFor: (req: Request) => ToolContext, guard?: Guard) {
  // Also rejects non-local Host and Origin headers (DNS rebinding).
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  app.disable('x-powered-by');
  app.get('/healthz', (_req, res) => void res.json({ status: 'ok' }));
  if (guard) {
    app.get([guard.metadataPath, '/.well-known/oauth-protected-resource'], guard.metadata);
    app.all('/mcp', guard.handle);
  }
  app.all('/mcp', (req, res) => {
    const ctx = contextFor(req);
    // A handler per request, so one caller's delegated access can never serve another.
    const mcp = createMcpHandler(() => createMcpServer(ctx));
    res.once('close', () => void mcp.close());
    void toNodeHandler(mcp)(req, res, req.body);
  });
  return app;
}

/** The gateway: every MCP request passes the guard first. */
export const createApp = (guard: Guard) => serve(contextOf, guard);

/** The tools alone, without login. Only for tests and smoke scripts that check the connection to IIQ. */
export const createUnguardedApp = (ctx: ToolContext) => serve(() => ctx);
