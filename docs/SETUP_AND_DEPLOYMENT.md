# Setup and deployment

Use a test IIQ system. The gateway has no client login yet, so don't run it on a shared machine.

## 1. Prerequisites

| Need | Version | For |
|---|---|---|
| Node.js | 22 or later | The gateway. MCP Inspector may need a newer release |
| IdentityIQ | Tested on 8.0 | See [compatibility](../README.md#compatibility) |
| Java | 8 (default build) or 17 and later (`-Piiq9`) | Building the plugin |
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
- creates `.env` from `.env.example` if needed, readable only by you
- saves a random password there for the Basic fallback

Running it again changes nothing. To set a new password, add `--reset-password`.

## 4. OAuth client

1. In IIQ, open the **gear menu → Global Settings → API Authentication**.
2. Create a client named `iiq-mcp-gateway` with proxy user `svc_mcp_gateway`. It may be listed as **MCP Gateway Service**. Never choose `spadmin`: tokens carry the proxy user's rights.
3. Copy the values into `.env`:

| Setting | Where to find it |
|---|---|
| `IIQ_OAUTH_CLIENT_ID` | The long value in the client's row. It is not the client name |
| `IIQ_OAUTH_CLIENT_SECRET` | Click the **ⓘ icon** in the **Secret** column |

4. Check it:

```bash
npm run smoke:1
```

It should say `IIQ auth mode: oauth` and `All checks passed`.

**Basic auth fallback:** set `IIQ_AUTH_MODE=basic` to test before the OAuth client exists. The gateway accepts this only when IIQ is on the same machine.

## 5. Diagnostics plugin (optional)

Without this, the gateway offers only the four SCIM tools.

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

Disable the plugin on the Plugins page. The right and capability it added stay in IIQ but do nothing on their own. To turn off the tools as well, empty `IIQ_DIAG_USER` in `.env` and restart the gateway.

## 6. Settings

All settings are environment variables, normally in `.env`. Never commit that file.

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
| `GATEWAY_HOST` | `127.0.0.1` | Must be a loopback address |
| `GATEWAY_PORT` | `8090` | If you change it, update `.mcp.json` too |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

## 7. Run it

| Command | Purpose |
|---|---|
| `npm run preflight` | Checks Node, `.env`, IIQ and the port |
| `npm run dev` | Runs from source and restarts on changes |
| `npm run build && npm start` | Runs the compiled version |

### Claude Code

`.mcp.json` in this folder already points to the gateway:

```json
{
  "mcpServers": {
    "iiq": { "type": "http", "url": "http://localhost:8090/mcp" }
  }
}
```

Start the gateway, open Claude Code in this folder and approve the `iiq` server. To check the connection, run `claude mcp list`.

### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Choose Streamable HTTP and enter `http://localhost:8090/mcp`. If your Node version is too old for the latest Inspector, use `@modelcontextprotocol/inspector@1.0.9`.

### curl

```bash
curl -s http://localhost:8090/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_task_results","arguments":{"limit":3}}}'
```
