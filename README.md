# Zero-Trust IdentityIQ MCP Gateway

**Let AI assistants answer questions about SailPoint IdentityIQ without giving them an administrator login.**

![IdentityIQ: tested on 8.0](https://img.shields.io/badge/IdentityIQ-tested%20on%208.0-2ea44f)
![IdentityIQ 8.4 and 8.5: untested](https://img.shields.io/badge/IdentityIQ%208.4%20%7C%208.5-untested-lightgrey)
![IdentityIQ 9.0: experimental build](https://img.shields.io/badge/IdentityIQ%209.0-experimental%20build-orange)
![MCP: 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-blue)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

This is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server for IdentityIQ (IIQ). It gives clients such as Claude Code six read-only tools for identities, entitlements, roles, tasks and provisioning failures.

> **Status:** all three phases are built and tested on one machine. It is a lab and portfolio project, not a hardened product. Read [Before production](docs/ARCHITECTURE.md#before-production) before you use it for real.

## Why this exists

The quick way to connect an AI assistant to IIQ is to give it an administrator account. That creates three problems:

| With a raw admin login | With this gateway |
|---|---|
| A misled or mistaken assistant can create, change or delete identities | IIQ itself refuses writes, because the service accounts hold only read rights |
| Every stored field can reach the model, including passwords inside provisioning requests | Only named fields are returned. Provisioning changes show attribute names, never values |
| IIQ's logs show one shared admin, not who asked | People log in as themselves. A tamper-evident log names the person and the agent for every tool call |
| Anyone who can reach the assistant gets the admin's view | A policy checks each call. Looking up an administrator needs a special right |

## Architecture

```mermaid
flowchart LR
    C["Claude Code or<br/>another MCP client"] -->|"1. log in (PKCE)"| K["Keycloak :8180"]
    C -->|"2. MCP + user token"| G
    subgraph GW["Gateway :8090, holds no IIQ credentials"]
        G["Check token"] --> P["Check policy"] --> T["Six read-only tools"]
        P --> A[("Hash-chained<br/>audit log")]
    end
    P <-->|"3. exchange for a 60 s token<br/>naming user and agent"| K
    T -->|"4. delegated token"| B["Broker :8091<br/>checks the token again,<br/>holds the IIQ credentials"]
    subgraph IIQ["SailPoint IdentityIQ :8080"]
        SCIM["SCIM 2.0"]
        PL["Agent Diagnostics plugin"]
    end
    B -->|"OAuth client credentials"| SCIM
    B -->|"Basic, separate account"| PL
```

| Tool | Answers | Source | Scope |
|---|---|---|---|
| `get_identity_cube` | Who is this person, and what can they access? | SCIM | `iiq:read` |
| `search_entitlements` | Which entitlements exist? | SCIM | `iiq:read` |
| `list_roles` | Which roles exist, and what do they include? | SCIM | `iiq:read` |
| `get_task_results` | Did last night's aggregations work? | SCIM | `iiq:read` |
| `diagnose_provisioning_failures` | What failed to provision, and why? | Plugin | `iiq:diagnostics` |
| `inspect_task_error` | Why did this task fail? | Plugin | `iiq:diagnostics` |

## Security proofs

Three scripts attack the running system and check that it holds. All pass against Keycloak 26.8.4 and IIQ 8.0.

| Command | Attack | Expected |
|---|---|---|
| `npm run proofs 1` | Reuse a valid token that was issued for another application (confused deputy) | `401`, logged as `TOKEN_WRONG_AUDIENCE` |
| `npm run proofs 2` | An analyst looks up `spadmin` by name, in capitals and by internal id | `403` each time. An auditor gets `200` |
| `npm run proofs 3` | Change one letter in a copy of the audit log | The checker names the changed line. The real entry shows the person (`sub`) and the agent (`act`) |

![Terminal output of the three security proofs, all passing](docs/images/security-proofs.png)

## Quickstart

You need Node 22 or later, Docker, `openssl`, and an IIQ test system on this machine with console access. The two diagnostics tools also need the [plugin](docs/SETUP_AND_DEPLOYMENT.md#5-diagnostics-plugin-optional).

1. Get the code:

   ```bash
   git clone https://github.com/pujanbohora/iiq-mcp-gateway.git
   cd iiq-mcp-gateway
   npm install
   ```

2. Create the read-only service account. This changes IIQ, so [back it up first](docs/SETUP_AND_DEPLOYMENT.md#2-back-up-iiq). It also creates `.env.broker`:

   ```bash
   IIQ_HOME=/path/to/webapps/identityiq scripts/setup-iiq.sh
   ```

3. In IIQ, open **Global Settings → API Authentication** and create an OAuth client with proxy user `svc_mcp_gateway`. Put its ID and secret in `.env.broker` ([details](docs/SETUP_AND_DEPLOYMENT.md#4-oauth-client)), then test it:

   ```bash
   npm run smoke:1
   ```

4. Start Keycloak with three test users. This also creates `.env`:

   ```bash
   npm run setup:keycloak
   ```

5. Start the broker and the gateway:

   ```bash
   npm run dev
   ```

6. In a second terminal, run `npm run proofs`. Without the plugin, proof 3 fails, because it uses a diagnostics tool.

7. Open Claude Code in this folder, approve the `iiq` server, then run `/mcp` and choose **Authenticate**. Log in as `alice-analyst`, with the password from `.env.keycloak`. Ask: *"Which IdentityIQ tasks failed recently?"*

## Documentation

Start with the [documentation index](docs/README.md), or go straight to a guide:

| Guide | Read it to |
|---|---|
| [Setup and deployment](docs/SETUP_AND_DEPLOYMENT.md) | Install and configure everything |
| [Tools and API reference](docs/TOOLS_AND_API_REFERENCE.md) | Look up tool inputs, outputs and plugin endpoints |
| [Architecture](docs/ARCHITECTURE.md) | Understand the design and its trade-offs |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Fix common errors |
| [Contributing](CONTRIBUTING.md) | Add a tool or an endpoint |

## Roadmap

- [x] **Phase 1:** four SCIM tools, least-privilege service account
- [x] **Phase 2:** diagnostics plugin and two tools, with a separate account
- [x] **Phase 3:** Keycloak login (OAuth 2.1), RFC 8693 token exchange, access policy, hash-chained audit log

## Compatibility

| IdentityIQ | Status |
|---|---|
| 8.0 | Tested against a live system |
| 8.4, 8.5 | Expected to work with the default Java 8 build. **Not tested** |
| 9.0 | `-Piiq9` builds a `jakarta.ws.rs` version. It compiles, but **has not been built against or run on 9.0** |

If you try another version, please open an issue with the output of `npm run smoke:1` and `npm run smoke:2`. Remove names first: the output includes some from your IIQ.

## License

[MIT](LICENSE). SailPoint and IdentityIQ are trademarks of SailPoint Technologies. This project is independent and contains no SailPoint code; you supply the jars from your own licensed IIQ to build the plugin.
