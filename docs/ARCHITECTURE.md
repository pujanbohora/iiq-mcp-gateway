# Architecture

How the gateway works, and why it is built this way. Phase 3 is planned and is described only at the end.

## Components

```mermaid
flowchart TB
    subgraph gateway["Gateway (TypeScript)"]
        APP["app.ts<br/>HTTP, Host and Origin checks"] --> SRV["mcp/server.ts<br/>registers tools"]
        SRV --> TOOLS["mcp/tools/*<br/>input checks, safe errors"]
        TOOLS --> PORT["iiq/iiq-port.ts<br/>interfaces"]
        PORT --> SC["iiq-client.ts<br/>SCIM queries"]
        PORT --> DC["diagnostics-client.ts<br/>plugin queries"]
        SC --> PR["projections.ts<br/>allowlisted output"]
        DC --> PR
        SC --> H["iiq-http.ts<br/>GET only"]
        DC --> H
        H --> AU["iiq-auth.ts<br/>OAuth token or Basic"]
    end
    H --> IIQ["IdentityIQ"]
```

### MCP transport

`src/app.ts` serves MCP over Streamable HTTP at `/mcp`, using the official TypeScript SDK and Express.

- It listens on a loopback address only. `config.ts` refuses any other address until client login exists.
- Requests with a non-local `Host` or `Origin` header get `403`. This stops a web page from reaching the gateway through DNS rebinding.
- Each request gets a new MCP server object. The IIQ clients and the token cache are shared.

### IIQ authentication

IIQ needs two different logins, so the gateway uses two accounts:

| | SCIM | Diagnostics plugin |
|---|---|---|
| Account | `svc_mcp_gateway` | `svc_mcp_diag` |
| Login | OAuth 2.0 `client_credentials` | Basic |
| Rights | Read users, entitlements, roles, task results and the SCIM schema | `AgentDiagnosticsRead` only |

Neither account can do the other's job, and the live tests check this.

The OAuth token stays in memory and is shared by concurrent calls. It is renewed 60 seconds early, or at half its life if it is very short. If IIQ rejects a token, the gateway gets a new one and retries once.

The plugin account uses Basic auth because IIQ 8.0 accepts only Basic auth or a browser session on `/plugin/rest`, not OAuth tokens. The gateway refuses plain `http` unless IIQ is on the same machine.

### Queries

`scim-filter.ts` builds filters from fixed attribute names and escaped values. Callers never supply filter text, so a quote inside a name can't change the query. The live test proves this with a crafted name.

### Projection

`projections.ts` names every field that may leave the gateway and drops the rest. It also shortens long text and limits list sizes.

### Diagnostics plugin

| Class | Job |
|---|---|
| `AgentDiagnosticsResource` | The two endpoints. Extends IIQ's `BasePluginResource`, which supplies the IIQ context, and declares the required right |
| `TransactionQuery` | Checks the query parameters |
| `TransactionDiagnostics` | Searches transactions and copies out safe fields |
| `TaskErrorDiagnostics` | Collects a task's errors, warnings and partition problems |
| `SafeText` | Shortens text and masks credential patterns |

IIQ checks `@RequiredRight` before a method runs. The plugin installs the right, plus a capability that holds only that right.

## Request flows

### Looking up an identity

```mermaid
sequenceDiagram
    autonumber
    participant C as MCP client
    participant G as Gateway
    participant I as IdentityIQ
    C->>G: tools/call get_identity_cube
    G->>G: Validate input, build an escaped filter
    opt No valid token in memory
        G->>I: POST /oauth2/token (client_credentials)
        I-->>G: Access token
    end
    G->>I: GET /scim/v2/Users with a filter and named attributes
    I->>I: Check the service account's rights
    I-->>G: SCIM user
    G->>G: Keep only allowlisted fields
    G-->>C: Identity as JSON
```

### Diagnosing a provisioning failure

```mermaid
sequenceDiagram
    autonumber
    participant C as MCP client
    participant G as Gateway
    participant P as Diagnostics plugin
    participant R as IIQ repository
    C->>G: tools/call diagnose_provisioning_failures
    G->>G: Validate input
    G->>P: GET provisioning-transactions (Basic, svc_mcp_diag)
    P->>P: IIQ checks AgentDiagnosticsRead
    P->>R: Query ProvisioningTransaction with a limit
    R-->>P: Records, including the raw request
    P->>P: Copy named fields, drop values, mask error text
    P-->>G: Safe JSON
    G->>G: Project again, group by cause
    G-->>C: Causes and transactions
```

## Design decisions

**Output is limited to named fields.** This protects secrets, and it also protects the model's context window: a full IIQ identity can be very large, and irrelevant data makes answers worse. The cost is that a new field needs a code change.

**Provisioning values are dropped twice.** IIQ stores each error inside the same object as the values it was setting, which can include passwords. The plugin copies out attribute names only, and the gateway projects the result again. Masking free text is a last safety net and can't recognise every secret.

**Read-only is enforced by IIQ.** The gateway sends only GET requests to SCIM and the plugin, but that alone would rely on this code being correct. IIQ's built-in `SCIMExecutor` capability can also write, so setup creates a smaller one.

**A plugin rather than SQL.** SCIM doesn't expose provisioning transactions. Reading the database directly would skip IIQ's permission checks and depend on its internal tables.

**`javax` and `jakarta` differ in one class.** IIQ 9.0 moves REST classes from `javax.ws.rs` to `jakarta.ws.rs`, so one zip can't serve both. Only `AgentDiagnosticsResource` and one test use that package. The `iiq9` Maven profile rewrites the package name into `target/` before compiling, so there is one source tree.

**Version differences sit in one file.** `version-profile.ts` holds the paths, schema names and limits that may change between IIQ versions.

## Known limits

- **No client login.** Any program on the machine can call the gateway while it runs.
- **IIQ sees service accounts, not people.** Phase 3 will record the human in the gateway's audit log.
- **Task status is filtered in the gateway,** over the newest 200 results, because IIQ 8.0 can't filter it. The answer says when older results exist.
- **Retry search checks the newest 200 pending transactions,** because IIQ stores retry details where a query can't reach them.
- **Text from connected systems is untrusted.** An error message could contain instructions aimed at the model. The server tells clients to treat results as data, but the client has to honour that.

## Phase 3 plan

- Keycloak login with OAuth 2.1 and PKCE
- Token checks for signature, issuer and audience, with protected resource metadata (RFC 9728)
- Token exchange (RFC 8693), so that each call carries the human (`sub`) and the agent (`act`)
- A policy that denies by default and protects administrator identities
- A hash-chained audit log
- A separate broker process that holds the IIQ credentials, so the gateway doesn't
