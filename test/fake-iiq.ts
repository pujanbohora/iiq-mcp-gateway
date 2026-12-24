import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

const EXT = 'urn:ietf:params:scim:schemas:sailpoint:1.0:User';
/** Shape copied from a live IdentityIQ 8.0 response. */
export const rawUser = {
  id: 'c0a80138a2331a0081a2334a08d40017',
  userName: 'John Doe',
  displayName: 'John Doe',
  active: true,
  emails: [{ type: 'work', value: 'john.doe@example.com', primary: true }],
  meta: { location: 'http://localhost/Users/1' },
  [EXT]: {
    department: 'Engineering',
    riskScore: 250,
    capabilities: [],
    roles: [],
    entitlements: [{ application: 'Ledger', accountName: 'jdoe-privin', display: 'ledger_admins', value: 'group_name', $ref: 'http://localhost/x' }],
  },
  'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { manager: { displayName: 'Brian Chen', value: 'm1', $ref: 'http://localhost/m1' } },
};

export interface FakeIiq {
  url: string;
  tokenRequests: number;
  scim: { method: string; path: string; query: URLSearchParams; authorization: string | undefined }[];
  /** Replace to change SCIM behaviour. */
  respond: (path: string, query: URLSearchParams, req: IncomingMessage) => { status: number; body?: unknown; delayMs?: number; html?: boolean };
  tokenStatus: number;
  expiresIn: number;
  close(): Promise<void>;
}

export const listOf = (...Resources: unknown[]) => ({ status: 200, body: { totalResults: Resources.length, startIndex: 1, Resources } });

export async function startFakeIiq(): Promise<FakeIiq> {
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    req.resume();
    const send = (status: number, body: unknown, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type });
      res.end(JSON.stringify(body ?? {}));
    };
    if (url.pathname === '/oauth2/token') {
      fake.tokenRequests++;
      return send(fake.tokenStatus, { access_token: `t${fake.tokenRequests}`, token_type: 'bearer', expires_in: fake.expiresIn });
    }
    const path = url.pathname.replace('/scim/v2', '');
    fake.scim.push({ method: req.method!, path, query: url.searchParams, authorization: req.headers.authorization });
    const { status, body, delayMs = 0, html } = fake.respond(path, url.searchParams, req);
    setTimeout(() => send(status, body, html ? 'text/html' : undefined), delayMs);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const fake: FakeIiq = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    tokenRequests: 0,
    scim: [],
    respond: () => listOf(rawUser),
    tokenStatus: 200,
    expiresIn: 1200,
    close: () => {
      server.closeAllConnections();
      return new Promise((r) => server.close(() => r()));
    },
  };
  return fake;
}
