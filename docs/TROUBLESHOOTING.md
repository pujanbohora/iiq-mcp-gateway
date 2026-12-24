# Troubleshooting

Start with these two commands. They change nothing:

```bash
npm run preflight
npm run smoke:1
```

The gateway writes JSON log lines to its terminal. IIQ's own log is usually more detailed. With Docker, use `docker logs <iiq-container>`.

## The gateway won't start

| Message | Fix |
|---|---|
| `Invalid configuration:` | The lines below it name each setting to correct in `.env` |
| `could not start`, with `EADDRINUSE` | Another program uses the port. Stop it, or change `GATEWAY_PORT` here and in `.mcp.json` |
| `node: .env: not found` | Run `scripts/setup-iiq.sh`, or copy `.env.example` to `.env` |

## 401 and OAuth errors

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

A `403` from the **gateway** is different: the request had a `Host` or `Origin` header that isn't local. Use `localhost` or `127.0.0.1` in the URL.

## Plugin problems

| Symptom | Fix |
|---|---|
| `plugin is not installed or not enabled` | Check **gear menu → Plugins** |
| The two diagnostics tools are missing | Set `IIQ_DIAG_USER` and restart the gateway |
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
2. Run `claude mcp list` in the project folder. The `iiq` server should be connected.
3. If it isn't listed, open Claude Code in the folder that contains `.mcp.json`, and approve the server.
4. If the port differs, change the URL in `.mcp.json` to match `GATEWAY_PORT`.

A browser or a plain `curl` to `/mcp` returns an error even when all is well. The endpoint expects MCP messages with the headers shown in [the setup guide](SETUP_AND_DEPLOYMENT.md#curl).

## Results look wrong

- **An identity isn't found:** `userName` must match exactly, and in some systems it is the full name.
- **No entitlements:** run an identity refresh in IIQ, then try again.
- **Fewer results than expected:** check `total`, `nextStartIndex` and any `note` in the answer.
