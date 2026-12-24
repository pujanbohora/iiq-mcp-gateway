# Troubleshooting

Start with these two commands. They change nothing:

```bash
npm run preflight
npm run smoke:1
```

The gateway and the broker write JSON log lines to their terminal. One request has the same `correlationId` in both, in the audit log and in the `x-correlation-id` response header. IIQ's own log is usually more detailed. With Docker, use `docker logs <iiq-container>`.

## The gateway won't start

| Message | Fix |
|---|---|
| `Invalid configuration:` | The lines below it name each setting to correct in `.env` or `.env.broker` |
| `belongs in .env.broker, not in the gateway` | Move the `IIQ_` lines out of `.env` |
| `The audit log ... is damaged at line N` | The file was edited, or a write was cut off. Keep it as evidence, move it away, and start again |
| `could not start`, with `EADDRINUSE` | Another program uses the port. Stop it, or change `GATEWAY_PORT` or `BROKER_PORT`. A new gateway port also changes `GATEWAY_RESOURCE`, `.mcp.json` and the realm's audience |
| `node: .env: not found` | Run `npm run setup:keycloak` |
| `node: .env.broker: not found` | Run `scripts/setup-iiq.sh` |

## Login and access errors from the gateway

The audit log records the reason: `tail -3 var/audit.jsonl`.

| Answer | `denial_reason` | Fix |
|---|---|---|
| `401` | no entry | No token was sent. In Claude Code, run `/mcp` and authenticate |
| `401` | `TOKEN_EXPIRED` | Log in again |
| `401` | `TOKEN_WRONG_AUDIENCE` | The token is for another application, or `GATEWAY_RESOURCE` doesn't match the realm |
| `401` | `TOKEN_WRONG_ISSUER` | `OIDC_ISSUER` must match exactly, including `localhost` or `127.0.0.1` |
| `401` | `TOKEN_BAD_SIGNATURE` | Keycloak was recreated and has new keys. Log in again |
| `403` | `MISSING_SCOPE` | The user's role doesn't allow this tool |
| `403` | `NO_DELEGATION` | The user didn't agree to let the gateway act for them. Log in again |
| `403` | `PRIVILEGED_TARGET` | Working as intended. Only users with `iiq:privileged-audit` may see this identity |
| `503` | `TOKEN_KEYS_UNAVAILABLE` | Keycloak isn't running. Run `npm run setup:keycloak` |
| `503` | `EXCHANGE_FAILED` | Log in again. If that does not help, run `npm run setup:keycloak` to restore the permission |
| `503` | `TARGET_LOOKUP_FAILED` | The broker or IIQ isn't running |

**`invalid_scope` during login** means the client asked for a scope that its Keycloak client doesn't allow. Claude Code can add `offline_access`, which older copies of this realm refused. Rebuild Keycloak with `docker compose -f docker-compose.keycloak.yml down`, then `npm run setup:keycloak`.

**`Keycloak refused the admin login`** means `.env.keycloak` no longer matches the container. Remove the container with `docker compose -f docker-compose.keycloak.yml down`, then run the setup again.

## 401 and OAuth errors from IIQ

**`IdentityIQ refused the OAuth client`** means IIQ answered the token request with an error, usually `invalid_client`. Check that:

- `IIQ_OAUTH_CLIENT_ID` is the long generated value, not the client's name.
- `IIQ_OAUTH_CLIENT_SECRET` is the secret from the **ⓘ icon**, not the client ID.
- there are no quotes or spaces around the values.
- the client still exists under **Global Settings → API Authentication**.

**`IdentityIQ refused the request`** means the login worked at some point but IIQ rejected this call. **For SCIM, IIQ 8.0 returns `401` even when the login is right and only a permission is missing.** Check that:

- the OAuth client's proxy user is `svc_mcp_gateway`.
- that identity still has the capability `MCP Gateway Read Only`.

**Every Basic login fails, and IIQ logs `IllegalBlockSizeException`.** The stored password is damaged. The iiq console splits long encrypted values over two lines, and copying only the first causes this. Set a new one with `scripts/setup-iiq.sh --reset-password`, adding `--diagnostics` for the plugin account.

## 403 from the plugin

The login worked, but the account lacks the `AgentDiagnosticsRead` right.

1. Check that `IIQ_DIAG_USER` is `svc_mcp_diag`. The SCIM account is meant to be refused here.
2. In the iiq console, run `get Identity svc_mcp_diag` and look for the capability `MCP Diagnostics Read Only`.
3. If that capability is missing, reinstall the plugin, which adds it.

A `403` from the **gateway** is different: see [the table above](#login-and-access-errors-from-the-gateway). If there is no audit entry, the request had a `Host` or `Origin` header that isn't local.

## Plugin problems

| Symptom | Fix |
|---|---|
| `plugin is not installed or not enabled` | Check **gear menu → Plugins** |
| `Diagnostics is not set up` | Set `IIQ_DIAG_USER` in `.env.broker` and restart the broker |
| `Install the Agent Diagnostics plugin first` | Install the zip before `setup-iiq.sh --diagnostics` |
| `Use Java 8 for the default build` | Use `scripts/build-plugin.sh`, or set `JAVA_HOME` to Java 8 |
| `Could not find artifact sailpoint:identityiq` | Run `scripts/build-plugin.sh` once, so the jars reach your local Maven repository |
| Unit tests fail with `NoClassDefFoundError` | Use the script. It supplies IIQ's libraries to the tests |
| `Committed` finds nothing | IIQ records only failures by default |

## `javax` and `jakarta` errors

IIQ 8.x uses `javax.ws.rs`. IIQ 9.0 and Tomcat 10.1 use `jakarta.ws.rs`. A plugin built for one doesn't work on the other.

| Likely symptom | Cause | Fix |
|---|---|---|
| `NoClassDefFoundError: javax/ws/rs/...` on 9.0 | The 8.x zip was installed | Build with `-Piiq9` |
| `NoClassDefFoundError: jakarta/ws/rs/...` on 8.x | The 9.0 zip was installed | Use the default build |
| The plugin installs, but its endpoints return `404` | The server doesn't recognise the other package's annotations | Check which zip you installed |
| `UnsupportedClassVersionError` | Built with a newer Java than the server runs | Match the profile to your IIQ version |

These come from how the two packages work, not from a test on 9.0. If you see something else, please open an issue.

## Claude Code can't connect

1. Check that the gateway is running: `curl http://localhost:8090/healthz` should return `{"status":"ok"}`.
2. Run `claude mcp list` in the project folder. The `iiq` server should be connected, or say that it needs authentication.
3. If it isn't listed, open Claude Code in the folder that contains `.mcp.json`, and approve the server.
4. If the login page doesn't open or return, check that Keycloak runs on 8180 and that port 8765 is free.

A browser or a plain `curl` to `/mcp` returns an error even when all is well. The endpoint expects a token and MCP messages, as shown in [the setup guide](SETUP_AND_DEPLOYMENT.md#curl).

## Results look wrong

- **An identity isn't found:** `userName` must match exactly, and in some systems it is the full name.
- **No entitlements:** run an identity refresh in IIQ, then try again.
- **`diagnose_provisioning_failures` leaves some out:** privileged identities are hidden from users without `iiq:privileged-audit`.
- **Fewer results than expected:** check `total`, `nextStartIndex` and any `note` in the answer.
