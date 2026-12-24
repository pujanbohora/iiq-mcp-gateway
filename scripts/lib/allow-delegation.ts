/** Creates the one Keycloak permission a realm file does not carry here: the gateway, and only the gateway, may act for users. */
const BASE = 'http://localhost:8180';
const REALM = 'agentic-iam';
const PERMISSION = 'gateway-may-act-for-users';
const POLICY = 'only-the-gateway';

const login = await fetch(`${BASE}/realms/master/protocol/openid-connect/token`, {
  method: 'POST',
  body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: process.env['KC_BOOTSTRAP_ADMIN_USERNAME']!, password: process.env['KC_BOOTSTRAP_ADMIN_PASSWORD']! }),
});
if (!login.ok) throw new Error(`Keycloak refused the admin login (${login.status}). If .env.keycloak changed, recreate the container.`);
const { access_token } = (await login.json()) as { access_token: string };

async function admin<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/admin/realms/${REALM}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`Keycloak answered ${res.status} for ${path}`);
  return (await res.json()) as T;
}
const clientId = async (name: string) => (await admin<{ id: string }[]>(`/clients?clientId=${name}`))[0]!.id;

const server = `/clients/${await clientId('admin-permissions')}/authz/resource-server`;
const named = async (kind: string, name: string) => (await admin<{ name: string }[]>(`${server}/${kind}?name=${name}`)).some((x) => x.name === name);
if (!(await named('policy', POLICY))) await admin(`${server}/policy/client`, { name: POLICY, clients: [await clientId('iiq-mcp-gateway')] });
if (!(await named('permission', PERMISSION))) {
  await admin(`${server}/permission/scope`, { name: PERMISSION, resourceType: 'Users', scopes: ['delegate'], policies: [POLICY] });
}
console.log('Keycloak is ready: only the gateway may act for users.');
