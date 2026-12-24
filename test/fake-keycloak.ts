import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';

export const RESOURCE = 'http://localhost:8090/mcp';
export const CLIENT = 'iiq-mcp-gateway';

/** Signs real tokens and answers token requests the way Keycloak 26.8 did in a live test. */
export async function startFakeKeycloak() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const stranger = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

  const sign = (claims: JWTPayload, seconds = 300, key = privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iss: issuer, typ: 'Bearer', iat: now, exp: now + seconds, ...claims }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).sign(key);
  };
  /** A login token, as claude-code would get it. */
  const userToken = (name: string, scopes: string[], more: JWTPayload = {}, seconds?: number) =>
    sign({ sub: `id-${name}`, preferred_username: name, azp: 'claude-code', aud: [RESOURCE, CLIENT], scope: scopes.join(' '), may_act: { sub: 'gw', client_id: CLIENT }, ...more }, seconds);
  const delegated = (name: string, scope: string, more: JWTPayload = {}, seconds = 60) =>
    sign({ sub: `id-${name}`, azp: CLIENT, aud: 'iiq-broker', scope, act: { sub: 'gw', client_id: CLIENT }, ...more }, seconds);

  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c)).on('end', async () => {
      const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.url!.endsWith('/certs')) return send(200, { keys: [jwk] });
      const form = new URLSearchParams(raw);
      fake.requests.push(form);
      if (form.get('grant_type') === 'client_credentials') return send(200, { access_token: await sign({ sub: 'gw', azp: CLIENT, aud: 'iiq-broker', scope: '' }, 60) });
      if (fake.exchangeStatus !== 200) return send(fake.exchangeStatus, { error: 'invalid_request' });
      const subject = JSON.parse(Buffer.from(form.get('subject_token')!.split('.')[1]!, 'base64url').toString());
      send(200, { access_token: await delegated(String(subject.preferred_username), form.get('scope')!, fake.exchangeClaims) });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/realms/test`;
  const fake = {
    issuer, sign, userToken, delegated, strangerKey: stranger.privateKey,
    requests: [] as URLSearchParams[],
    exchangeStatus: 200,
    exchangeClaims: {} as JWTPayload,
    close: () => (server.closeAllConnections(), new Promise<void>((r) => server.close(() => r()))),
  };
  return fake;
}
export type FakeKeycloak = Awaited<ReturnType<typeof startFakeKeycloak>>;
