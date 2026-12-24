# Setup and deployment

Use a test IIQ system. For real use, first read [Before production](ARCHITECTURE.md#before-production).

## 1. Prerequisites

| Need | Version | For |
|---|---|---|
| Node.js | 22 or later | The gateway. MCP Inspector may need a newer release |
| IdentityIQ | Tested on 8.0 | See [compatibility](../README.md#compatibility) |
| Java | 8 (default build) or 17 and later (`-Piiq9`) | Building the plugin |
| Docker | A version with Compose v2 | Keycloak |
| Maven | Not needed | The included wrapper, `mvnw`, downloads it |
| `openssl`, `bash`, `unzip` | Any | The setup and build scripts |

The setup script runs `WEB-INF/bin/iiq console`, so run it where that command works and can reach the IIQ database. If IIQ is in Docker, that can be a host folder mounted into the container, as long as its `iiq.properties` can reach the database from the host.

```bash
git clone https://github.com/pujanbohora/iiq-mcp-gateway.git
cd iiq-mcp-gateway
npm install
```

## 2. Back up IIQ

The setup script and the plugin both write to the IIQ repository. Take a database backup first. For MySQL:

```bash
mysqldump --single-transaction --no-tablespaces --routines --triggers identityiq | gzip > identityiq-backup.sql.gz
```

Keep the backup private. It contains identity data and encrypted passwords.

## 3. Read-only service account

```bash
IIQ_HOME=/path/to/webapps/identityiq scripts/setup-iiq.sh
```

This script:
- creates the capability `MCP Gateway Read Only` and the identity `svc_mcp_gateway`
- creates `.env.broker` from `.env.broker.example` if needed, readable only by you
- saves a random password there for the Basic fallback

Running it again changes nothing. To set a new password, add `--reset-password`.

## 4. OAuth client

1. In IIQ, open the **gear menu → Global Settings → API Authentication**.
2. Create a client named `iiq-mcp-gateway` with proxy user `svc_mcp_gateway`. It may be listed as **MCP Gateway Service**. Never choose `spadmin`: tokens carry the proxy user's rights.
3. Copy the values into `.env.broker`:

| Setting | Where to find it |
|---|---|
| `IIQ_OAUTH_CLIENT_ID` | The long value in the client's row. It is not the client name |
| `IIQ_OAUTH_CLIENT_SECRET` | Click the **ⓘ icon** in the **Secret** column |

4. Check it:

```bash
npm run smoke:1
```

It should say `IIQ auth mode: oauth` and `All checks passed`.

**Basic auth fallback:** set `IIQ_AUTH_MODE=basic` to test before the OAuth client exists. The broker accepts this only when IIQ is on the same machine.

## 5. Diagnostics plugin (optional)

Without this, the four SCIM tools work, and the two diagnostics tools answer that diagnostics isn't set up.

### Build

For IIQ 8.x with Java 8:

```bash
IIQ_HOME=/path/to/webapps/identityiq scripts/build-plugin.sh
```

This creates `iiq-agent-diagnostics-plugin/target/agent-diagnostics.zip`.

For IIQ 9.0 with Java 17 or later (**experimental, never run on 9.0**):

```bash
IIQ_HOME=/path/to/iiq-9/webapps/identityiq scripts/build-plugin.sh -Piiq9
```

This creates `agent-diagnostics-iiq9.zip` in the same folder.

The script copies two SailPoint jars from your IIQ into your local Maven repository, then runs the Maven build. The unit tests need IIQ's other libraries, which the script also supplies. Once the jars are there, you can run Maven yourself without tests, setting the version to match your IIQ:

```bash
cd iiq-agent-diagnostics-plugin
./mvnw clean package -DskipTests -Diiq.version=8.0
./mvnw clean package -DskipTests -Piiq9 -Diiq.version=9.0
```

Run only the line you need: each one cleans the other's output.

### Install

**In the UI (tested):** open the **gear menu → Plugins → New** and drop in the zip.

**In the iiq console (documented by IIQ 8.0's own help, not tested here):** run `plugin install /path/to/agent-diagnostics.zip`. If the console runs inside a container, the path must exist there. A running server may need a restart to load it.

IIQ stores the plugin in its database, so it survives container restarts.

### Create its account

```bash
IIQ_HOME=/path/to/webapps/identityiq scripts/setup-iiq.sh --diagnostics
npm run smoke:2
```

Then check the IIQ log for errors. With Docker, use `docker logs <iiq-container>`.

### Roll back

Disable the plugin on the Plugins page. The right and capability it added stay in IIQ but do nothing on their own. To turn off the tools as well, empty `IIQ_DIAG_USER` in `.env.broker` and restart the broker.

## 6. Keycloak

```bash
npm run setup:keycloak
```

This script:
- creates `.env.keycloak` with random passwords, and puts the gateway's client secret in `.env`
- starts Keycloak 26.8.4 on `localhost:8180` with the realm `agentic-iam`
- lets the gateway, and no other client, act for users

It is safe to run again. The test users' passwords are in `.env.keycloak`:

| User | Role | Can get these scopes |
|---|---|---|
| `alice-analyst` | Reader | `iiq:read` |
| `bob-engineer` | Diagnostician | `iiq:read`, `iiq:diagnostics` |
| `carol-auditor` | Privileged auditor | `iiq:read`, `iiq:diagnostics`, `iiq:privileged-audit` |

Keycloak keeps its data inside the container. `docker compose -f docker-compose.keycloak.yml down` removes it, and the script builds it again.

## 7. Settings

Each process has its own file. Never commit either. The gateway refuses to start if it finds IIQ passwords or secrets.

**`.env` (gateway)**

| Variable | Default | Meaning |
|---|---|---|
| `GATEWAY_HOST` | `127.0.0.1` | Must be a loopback address |
| `GATEWAY_PORT` | `8090` | Port to listen on |
| `GATEWAY_RESOURCE` | `http://localhost:8090/mcp` | Public address. Must match the audience in the Keycloak realm and the URL in `.mcp.json` |
| `OIDC_ISSUER` | `http://localhost:8180/realms/agentic-iam` | Keycloak realm |
| `GATEWAY_CLIENT_ID` | `iiq-mcp-gateway` | The gateway's Keycloak client |
| `GATEWAY_CLIENT_SECRET` | none, required | Written by the Keycloak script |
| `BROKER_URL` | `http://127.0.0.1:8091` | Where the broker listens |
| `BROKER_AUDIENCE` | `iiq-broker` | Audience of exchanged tokens |
| `UPSTREAM_TIMEOUT_MS` | `15000` | Limit for each call to Keycloak and the broker |
| `POLICY_FILE` | `policies/policies.json` | Access rules |
| `AUDIT_FILE` | `var/audit.jsonl` | Audit log |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

**`.env.broker` (broker)**

| Variable | Default | Meaning |
|---|---|---|
| `IIQ_BASE_URL` | none, required | IIQ address, including `/identityiq`. Must be `https` unless IIQ is on this machine |
| `IIQ_AUTH_MODE` | `oauth` | `oauth`, or `basic` for local tests |
| `IIQ_OAUTH_CLIENT_ID` | none | Required for `oauth` |
| `IIQ_OAUTH_CLIENT_SECRET` | none | Required for `oauth` |
| `IIQ_BASIC_USER` | none | Required for `basic` |
| `IIQ_BASIC_PASSWORD` | none | Required for `basic`. Written by the setup script |
| `IIQ_DIAG_USER` | none | Turns on the diagnostics tools |
| `IIQ_DIAG_PASSWORD` | none | Required when `IIQ_DIAG_USER` is set. Written by the setup script |
| `IIQ_TIMEOUT_MS` | `15000` | Limit for each call to IIQ |
| `BROKER_HOST` | `127.0.0.1` | Must be a loopback address |
| `BROKER_PORT` | `8091` | Port to listen on |
| `BROKER_AUDIENCE` | `iiq-broker` | Audience it accepts |
| `BROKER_ACTOR` | `iiq-mcp-gateway` | The only client it lets act for users |
| `OIDC_ISSUER` | `http://localhost:8180/realms/agentic-iam` | Keycloak realm |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

**Upgrading from Phase 2?** Move every `IIQ_` line from `.env` to `.env.broker`, then run `npm run setup:keycloak`.

## 8. Run it

| Command | Purpose |
|---|---|
| `npm run preflight` | Checks Node, the settings files, IIQ, Keycloak and the ports |
| `npm run dev` | Builds, then runs the broker and the gateway together |
| `npm run build`, then `npm run start:broker` and `npm start` | Runs them separately, in two terminals |
| `npm run proofs` | Runs the three [security proofs](../README.md#security-proofs) |
| `npm run audit:verify` | Checks the audit log and prints its head hash |

`npm run audit:verify -- var/audit.jsonl <saved-head>` also checks that the log still contains a head hash you saved earlier.

`npm run smoke:1` and `smoke:2` test the connection to IIQ directly, without login or policy.

### Claude Code

`.mcp.json` in this folder already points to the gateway:

```json
{
  "mcpServers": {
    "iiq": {
      "type": "http",
      "url": "http://localhost:8090/mcp",
      "oauth": { "clientId": "claude-code", "callbackPort": 8765 }
    }
  }
}
```

1. Start the gateway and open Claude Code in this folder. Approve the `iiq` server.
2. Run `/mcp`, choose `iiq`, then **Authenticate**. A browser opens.
3. Log in as one of the test users and agree to the request. It includes letting the gateway act for you.

To switch users, clear the login in `/mcp`, sign out of Keycloak in the browser, and authenticate again.

### MCP Inspector

The simplest way is to pass a token for a test user (`alice`, `bob` or `carol`). Tokens last five minutes:

```bash
npx @modelcontextprotocol/inspector@1.0.9 --cli http://localhost:8090/mcp --transport http \
  --header "Authorization: Bearer $(npx tsx scripts/get-token.ts bob)" --method tools/list
```

Version 1.0.9 is deprecated but runs on older Node 24 releases. The current version needs Node 24.22.1 or later. The realm also has a client named `mcp-inspector` for logging in from Inspector's web page; that route hasn't been tested.

### curl

```bash
TOKEN=$(npx tsx scripts/get-token.ts alice)
curl -si http://localhost:8090/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_task_results","arguments":{"limit":3}}}'
```

`get-token.ts` logs in through the real login pages, using the generated test passwords. It is for this lab only.
