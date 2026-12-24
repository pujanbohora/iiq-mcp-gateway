# IIQ Agent Diagnostics Plugin

Two read-only REST endpoints that explain why IdentityIQ (IIQ) provisioning or tasks failed. The MCP gateway uses them, and they also work on their own.

| Endpoint under `/identityiq/plugin/rest/agent-diagnostics` | Returns |
|---|---|
| `GET /provisioning-transactions` | Recent transactions with error messages |
| `GET /task-errors/{taskResultId}` | A task's errors, warnings, partition problems and stored stack trace |

- **Build and install:** [setup guide](../docs/SETUP_AND_DEPLOYMENT.md#5-diagnostics-plugin-optional)
- **Parameters and status codes:** [API reference](../docs/TOOLS_AND_API_REFERENCE.md#plugin-rest-api)
- **Design:** [architecture](../docs/ARCHITECTURE.md#diagnostics-plugin)

## Security

- Every endpoint needs the `AgentDiagnosticsRead` right. The plugin installs it, plus a capability that holds nothing else.
- Attribute names are returned, never their values.
- Common credential patterns in error text are masked, but masking can't recognise every secret.

## Build profiles

| Profile | IIQ | Java | REST package | Status |
|---|---|---|---|---|
| `iiq8` (default) | 8.x | 8 | `javax.ws.rs` | Tested on 8.0 |
| `iiq9` | 9.0 | 17 or later | `jakarta.ws.rs` | Compiles; never run on 9.0 |
