# Architecture

How the gateway works, and why it is built this way.

## Components

Two processes share one codebase. The gateway faces the client and knows no IIQ credentials. The broker holds them and faces IIQ.

```mermaid
flowchart TB
    subgraph gateway["Gateway process"]
        APP["app.ts<br/>HTTP, Host and Origin checks"] --> GUARD["security/guard.ts<br/>every request passes here"]
        GUARD --> TOK["tokens.ts<br/>signature, issuer, audience"]
        GUARD --> POL["policy-engine.ts<br/>policies.json"]
        GUARD --> EX["token-exchange.ts<br/>RFC 8693"]
        GUARD --> AUD["audit-log.ts<br/>hash chain"]
        GUARD --> TOOLS["mcp/tools/*<br/>six tools"]
        TOOLS --> BC["broker-client.ts"]
    end
    BC -->|"delegated token"| BA
    subgraph broker["Broker process"]
        BA["broker-app.ts<br/>checks the token again"] --> OPS["operations.ts<br/>allowlist, scope per operation"]
        OPS --> SC["iiq-client.ts<br/>SCIM"]
        OPS --> DC["diagnostics-client.ts<br/>plugin"]
        SC --> PR["projections.ts<br/>allowlisted output"]
        DC --> PR
    end
    SC --> IIQ["IdentityIQ"]
    DC --> IIQ
```

### Login and tokens

The gateway is an OAuth 2.1 protected resource. Keycloak does the login.

| Check | Standard | Why |
|---|---|---|
| `401` with `WWW-Authenticate`, and `/.well-known/oauth-protected-resource/mcp` | RFC 9728 | A client can find the login service by itself |
| PKCE with `S256` for every public client | OAuth 2.1 | A stolen login code is useless |
| Signature (RS256 only), issuer and lifetime | RFC 9068 style JWT checks | Rejects forged, foreign and old tokens |
| Audience must be the gateway's own address | RFC 8707 | A token issued for another application doesn't work here |
| Token type must be `Bearer` | Keycloak claim | ID and refresh tokens don't work as access tokens |

Keycloak sets the audience from the realm's client settings, not from the `resource` parameter that clients send. The check in the gateway is the same either way.

Claude Code can also ask for `offline_access`, which lets it renew a login. The realm allows it, but with the same limits as a normal session: 30 minutes without use, 8 hours in total.

### Acting for a user

The gateway never passes the user's token on. It swaps it at Keycloak (RFC 8693) for a new one that:

- is meant for the broker only and lives 60 seconds
- has exactly one scope, the one the tool needs
- carries both the user (`sub`) and the gateway (`act`)

This works only if the user agreed to it at login (the `may_act` claim) and Keycloak lets this gateway act for users. The gateway checks what comes back, because Keycloak takes the new token's scopes from the gateway's settings and not from the user's token.

The broker accepts nothing else. The user's own token, the gateway's own token and an expired delegated token are all refused; the tests cover each case.

### Policy

`policies/policies.json` denies by default. The guard judges every `tools/call` in two stages:

1. **Tool:** is it in the policy, and does the token have its scope?
2. **Target:** if the call names one identity, the guard looks it up and judges who it really is. `spadmin` and holders of the listed capabilities need `iiq:privileged-audit`.

Stage 2 uses the looked-up identity because names alone are easy to get around: IIQ ignores capitals, and an internal id shows no name. For the same reason, a search without a name leaves privileged identities out of its results.

The guard validates arguments with the tool's own rules first and passes on those exact values, so policy and tool never see different input. It refuses JSON-RPC batches.

### Audit log

`var/audit.jsonl` gets one line per event:

| Event | When |
|---|---|
| `DECISION` | Before a tool runs, for `ALLOW` and `DENY` |
| `RESULT` | After an allowed call, with its outcome and duration |
| `AUTH_FAILURE` | A token was presented and rejected. It names no user, because nothing in that token can be trusted |

Requests with no token at all get a `401` but no entry, since every client starts that way.

Each line holds the hash of the line before it, so an edit, a removal or a reordering breaks the chain at that line. If a decision can't be written, the call doesn't run. If the file is damaged, the gateway won't start.

### MCP transport

`src/app.ts` serves MCP over Streamable HTTP at `/mcp`, using the official TypeScript SDK and Express.

- Both processes listen on a loopback address only. `config.ts` refuses any other address, because this build has no TLS.
- Requests with a non-local `Host` or `Origin` header get `403`. This stops a web page from reaching the gateway through DNS rebinding.
- Each request gets its own MCP server object with its own delegated token, so one user's access can't serve another.

### IIQ authentication

IIQ needs two different logins, so the broker uses two accounts:

| | SCIM | Diagnostics plugin |
|---|---|---|
| Account | `svc_mcp_gateway` | `svc_mcp_diag` |
| Login | OAuth 2.0 `client_credentials` | Basic |
| Rights | Read users, entitlements, roles, task results and the SCIM schema | `AgentDiagnosticsRead` only |

Neither account can do the other's job, and the live tests check this.

The OAuth token stays in memory and is shared by concurrent calls. It is renewed 60 seconds early, or at half its life if it is very short. If IIQ rejects a token, the broker gets a new one and retries once.

The plugin account uses Basic auth because IIQ 8.0 accepts only Basic auth or a browser session on `/plugin/rest`, not OAuth tokens. The broker refuses plain `http` unless IIQ is on the same machine.

### Queries

`scim-filter.ts` builds filters from fixed attribute names and escaped values. Callers never supply filter text, so a quote inside a name can't change the query. The live test proves this with a crafted name.

### Projection

`projections.ts` names every field that may leave the broker and drops the rest. It also shortens long text and limits list sizes.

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
    participant K as Keycloak
    participant B as Broker
    participant I as IdentityIQ
    C->>G: tools/call get_identity_cube, no token
    G-->>C: 401 and where to log in
    C->>K: Log in with PKCE, agree to delegation
    K-->>C: User token for the gateway
    C->>G: tools/call with the user token
    G->>G: Check token, tool and scope
    G->>K: Exchange (user token + gateway token)
    K-->>G: 60 s token with sub and act
    G->>B: Who is this identity really?
    B->>I: GET /scim/v2/Users
    B-->>G: Name and capabilities
    alt Privileged, without iiq:privileged-audit
        G->>G: Write DENY
        G-->>C: 403
    else Allowed
        G->>G: Write ALLOW
        G->>B: getIdentity
        B->>I: GET /scim/v2/Users
        B-->>G: Allowlisted fields
        G->>G: Write RESULT
        G-->>C: Identity as JSON
    end
```

### Diagnosing a provisioning failure

The login and exchange steps are the same as above.

```mermaid
sequenceDiagram
    autonumber
    participant G as Gateway
    participant B as Broker
    participant P as Diagnostics plugin
    participant R as IIQ repository
    G->>B: findTransactions, delegated token with iiq:diagnostics
    B->>P: GET provisioning-transactions (Basic, svc_mcp_diag)
    P->>P: IIQ checks AgentDiagnosticsRead
    P->>R: Query ProvisioningTransaction with a limit
    R-->>P: Records, including the raw request
    P->>P: Copy named fields, drop values, mask error text
    P-->>B: Safe JSON
    B->>B: Project again
    B-->>G: Transactions
    G->>B: Which of these identities are privileged?
    G->>G: Leave those out, group the rest by cause
```

## Design decisions

**Output is limited to named fields.** This protects secrets, and it also protects the model's context window: a full IIQ identity can be very large, and irrelevant data makes answers worse. The cost is that a new field needs a code change.

**Provisioning values are dropped twice.** IIQ stores each error inside the same object as the values it was setting, which can include passwords. The plugin copies out attribute names only, and the broker projects the result again. Masking free text is a last safety net and can't recognise every secret.

**Read-only is enforced by IIQ.** The broker sends only GET requests to SCIM and the plugin, but that alone would rely on this code being correct. IIQ's built-in `SCIMExecutor` capability can also write, so setup creates a smaller one.

**The broker is a separate process.** IIQ can't check Keycloak tokens, so something must do it before IIQ is called. If the gateway did it alone, a fault there would expose the IIQ credentials. The cost is a second process and a second token check per call.

**A plugin rather than SQL.** SCIM doesn't expose provisioning transactions. Reading the database directly would skip IIQ's permission checks and depend on its internal tables.

**`javax` and `jakarta` differ in one class.** IIQ 9.0 moves REST classes from `javax.ws.rs` to `jakarta.ws.rs`, so one zip can't serve both. Only `AgentDiagnosticsResource` and one test use that package. The `iiq9` Maven profile rewrites the package name into `target/` before compiling, so there is one source tree.

**Version differences sit in one file.** `version-profile.ts` holds the paths, schema names and limits that may change between IIQ versions.

## Known limits

- **IIQ sees service accounts, not people.** The gateway's audit log is what links a call to a person. The broker's log has the same correlation id.
- **A refusal reveals something.** `403` means the identity exists and is privileged, while an unknown name gives `found: false`.
- **Task text isn't filtered by person.** A task's name, launcher or error message can mention a privileged identity.
- **The hash chain shows tampering but doesn't prevent it.** Someone who can write the file can rebuild the whole chain. Save the head hash elsewhere to catch that.
- **A taken-over gateway could misuse the tokens it receives** while they are valid, and could stop writing honest audit entries. It still couldn't reach the IIQ credentials or act for users who aren't connected.
- **Task status is filtered in the broker,** over the newest 200 results, because IIQ 8.0 can't filter it. The answer says when older results exist.
- **Retry search checks the newest 200 pending transactions,** because IIQ stores retry details where a query can't reach them.
- **Text from connected systems is untrusted.** An error message could contain instructions aimed at the model. The server tells clients to treat results as data, but the client has to honour that.

## Before production

This runs on one machine for learning and demonstration. A real deployment would need at least:

- **Keycloak:** its production mode, TLS, a real database, your own users and multi-factor login. `docker-compose.keycloak.yml` uses development mode. Delegated token exchange is a **preview** feature in 26.8, which Keycloak doesn't support for production.
- **TLS** on the gateway and the broker, and mutual TLS between them.
- **Separate accounts:** run the gateway and the broker as different operating system users or containers. Here one user can read both settings files.
- **A secret manager** instead of `.env` files.
- **Audit entries sent to write-once storage** or a SIEM as they are written.
- **Your own privileged list** in `policies.json`. Which capabilities and names count as privileged differs in every IIQ.
- **Rate limits** and a review by your security team.
