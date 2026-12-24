import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export const ISSUER = 'http://localhost:8180/realms/agentic-iam';
const REDIRECT = 'http://localhost:8765/callback';
const DELEGATION = 'delegation:client:iiq-mcp-gateway';
export type TestUser = 'alice-analyst' | 'bob-engineer' | 'carol-auditor';

/**
 * Logs a lab test user in through the real browser flow: PKCE, login page, consent page, code exchange.
 * It asks for the same extra scopes as Claude Code, including offline_access.
 * It fills in the pages itself, so it works only with the generated test users in .env.keycloak.
 */
export async function login(user: TestUser, scopes: string[], client = 'claude-code'): Promise<string> {
  if (!existsSync('.env.keycloak')) throw new Error('.env.keycloak is missing: run scripts/setup-keycloak.sh');
  const password = parseEnv(readFileSync('.env.keycloak', 'utf8'))[`${user.split('-')[0]!.toUpperCase()}_PASSWORD`]!;
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('hex');
  const cookies = new Map<string, string>();
  const visit = async (url: string, form?: Record<string, string>) => {
    if (!url.startsWith(`${ISSUER}/`)) throw new Error('The login left Keycloak');
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
      ...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      cookies.set(pair!.slice(0, pair!.indexOf('=')), pair!.slice(pair!.indexOf('=') + 1));
    }
    return { location: res.headers.get('location'), html: await res.text() };
  };

  const query = new URLSearchParams({
    client_id: client, response_type: 'code', redirect_uri: REDIRECT, scope: [...scopes, DELEGATION, 'offline_access'].join(' '), state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: 'http://localhost:8090/mcp',
  });
  let page = await visit(`${ISSUER}/protocol/openid-connect/auth?${query}`);
  for (let step = 0; step < 8; step++) {
    if (page.location?.startsWith(REDIRECT)) {
      const back = new URL(page.location).searchParams;
      if (back.get('state') !== state) throw new Error('Wrong state in the login answer');
      if (back.get('iss') !== ISSUER) throw new Error('Wrong issuer in the login answer (RFC 9207)');
      if (!back.get('code')) throw new Error(`Login failed: ${back.get('error')}`);
      const res = await fetch(`${ISSUER}/protocol/openid-connect/token`, {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: client, code: back.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier }),
      });
      const body = (await res.json()) as { access_token?: string; error?: string };
      if (!body.access_token) throw new Error(`No token: ${body.error}`);
      return body.access_token;
    }
    if (page.location) {
      page = await visit(new URL(page.location, ISSUER).href);
      continue;
    }
    const action = /<form[^>]*action="([^"]+)"/.exec(page.html)?.[1]?.replaceAll('&amp;', '&');
    if (!action) throw new Error('Keycloak showed an unexpected page');
    const hidden = Object.fromEntries([...page.html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    page = await visit(new URL(action, ISSUER).href, page.html.includes('name="password"') ? { username: user, password } : { ...hidden, accept: 'Yes' });
  }
  throw new Error('The login did not finish');
}

/** Reads a token's claims without checking it. For display only. */
export const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, any>;
