# Zero-Trust IdentityIQ MCP Gateway

**Let AI assistants answer questions about SailPoint IdentityIQ without giving them an administrator login.**

![IdentityIQ: tested on 8.0](https://img.shields.io/badge/IdentityIQ-tested%20on%208.0-2ea44f)
![IdentityIQ 8.4 and 8.5: untested](https://img.shields.io/badge/IdentityIQ%208.4%20%7C%208.5-untested-lightgrey)
![IdentityIQ 9.0: experimental build](https://img.shields.io/badge/IdentityIQ%209.0-experimental%20build-orange)
![MCP: 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-blue)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

This is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server for IdentityIQ (IIQ). It gives clients such as Claude Code six read-only tools for identities, entitlements, roles, tasks and provisioning failures.

> **Status:** Phases 1 and 2 of 3 are complete. **The gateway has no client login yet**, so it listens on your own machine only. Client login, policy and audit are Phase 3. Don't expose it to a network.

## Why this exists

The quick way to connect an AI assistant to IIQ is to give it an administrator account. That creates three problems:

| With a raw admin login | With this gateway |
|---|---|
| A misled or mistaken assistant can create, change or delete identities | IIQ itself refuses writes, because the service accounts hold only read rights |
| Every stored field can reach the model, including passwords inside provisioning requests | Only named fields are returned. Provisioning changes show attribute names, never values |
| IIQ's logs show one shared admin, not who asked | Phase 3 adds per-user login and a tamper-evident audit log |

## Architecture

```mermaid
flowchart LR
    C["Claude Code or<br/>another MCP client"] -->|"MCP over HTTP"| T
    subgraph GW["MCP Gateway :8090"]
        P3["Phase 3, planned:<br/>login, policy, token exchange, audit"]
        T["Six read-only tools"] --> S["SCIM client"]
        T --> D["Diagnostics client"]
    end
    S -->|"OAuth 2.0 client credentials"| SCIM["SCIM 2.0<br/>/scim/v2"]
    D -->|"Basic auth, separate account"| PL["Agent Diagnostics plugin<br/>/plugin/rest/agent-diagnostics"]
    subgraph IIQ["SailPoint IdentityIQ :8080"]
        SCIM
        PL
    end
    P3 -.-> T
    style P3 stroke-dasharray: 5 5
```

| Tool | Answers | Source |
|---|---|---|
| `get_identity_cube` | Who is this person, and what can they access? | SCIM |
| `search_entitlements` | Which entitlements exist? | SCIM |
| `list_roles` | Which roles exist, and what do they include? | SCIM |
| `get_task_results` | Did last night's aggregations work? | SCIM |
| `diagnose_provisioning_failures` | What failed to provision, and why? | Plugin |
| `inspect_task_error` | Why did this task fail? | Plugin |

## Quickstart

You need Node 22 or later, and an IIQ test system on this machine with console access. This sets up the four SCIM tools; the two diagnostics tools also need the [plugin](docs/SETUP_AND_DEPLOYMENT.md#5-diagnostics-plugin-optional).

1. Get the code:

   ```bash
   git clone https://github.com/pujanbohora/iiq-mcp-gateway.git
   cd iiq-mcp-gateway
   npm install
   ```

2. Create the read-only service account. This changes IIQ, so [back it up first](docs/SETUP_AND_DEPLOYMENT.md#2-back-up-iiq). It also creates your `.env` file:

   ```bash
   IIQ_HOME=/path/to/webapps/identityiq scripts/setup-iiq.sh
   ```

3. In IIQ, open **Global Settings → API Authentication** and create an OAuth client with proxy user `svc_mcp_gateway`. Put its ID and secret in `.env` ([details](docs/SETUP_AND_DEPLOYMENT.md#4-oauth-client)).

4. Test the connection, then start the gateway:

   ```bash
   npm run smoke:1
   npm run dev
   ```

5. Open Claude Code in this folder, approve the `iiq` server, and ask: *"Which IdentityIQ tasks failed recently?"*

## Documentation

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
- [ ] **Phase 3:** Keycloak login (OAuth 2.1), RFC 8693 token exchange, access policy, hash-chained audit log

## Compatibility

| IdentityIQ | Status |
|---|---|
| 8.0 | Tested against a live system |
| 8.4, 8.5 | Expected to work with the default Java 8 build. **Not tested** |
| 9.0 | `-Piiq9` builds a `jakarta.ws.rs` version. It compiles, but **has not been built against or run on 9.0** |

If you try another version, please open an issue with the output of `npm run smoke:1` and `npm run smoke:2`. Remove names first: the output includes some from your IIQ.

## License

[MIT](LICENSE). SailPoint and IdentityIQ are trademarks of SailPoint Technologies. This project is independent and contains no SailPoint code; you supply the jars from your own licensed IIQ to build the plugin.
