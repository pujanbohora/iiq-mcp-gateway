# Documentation

## Which guide do I need?

| I want to | Read |
|---|---|
| Know what this project is | [Project overview](../README.md) |
| Understand the design and its limits | [Architecture](ARCHITECTURE.md) |
| Install it, or look up a setting | [Setup and deployment](SETUP_AND_DEPLOYMENT.md) |
| Look up a tool, scope or endpoint | [Tools and API reference](TOOLS_AND_API_REFERENCE.md) |
| Fix an error | [Troubleshooting](TROUBLESHOOTING.md) |
| Build or port the IIQ plugin | [Plugin guide](../iiq-agent-diagnostics-plugin/README.md) |
| Add a tool or an endpoint | [Contributing](../CONTRIBUTING.md) |

New here? Read the overview, then the architecture guide, then set it up.

## Where things are in the code

| Topic | File |
|---|---|
| Order of security checks | [`src/security/guard.ts`](../src/security/guard.ts) |
| Token checks | [`src/security/tokens.ts`](../src/security/tokens.ts) |
| Token exchange (`sub` and `act`) | [`src/security/token-exchange.ts`](../src/security/token-exchange.ts) |
| Access rules | [`policies/policies.json`](../policies/policies.json) |
| Audit log and its checker | [`src/security/audit-log.ts`](../src/security/audit-log.ts) |
| Broker, the only part with IIQ credentials | [`src/broker/broker-app.ts`](../src/broker/broker-app.ts) |
| The six tools | [`src/mcp/tools/`](../src/mcp/tools) |
| Fields that may leave IIQ | [`src/iiq/projections.ts`](../src/iiq/projections.ts) |
| Keycloak realm | [`keycloak/realm-export.json`](../keycloak/realm-export.json) |
| Security proofs | [`scripts/proofs.ts`](../scripts/proofs.ts) |

## Everyday commands

| Command | Purpose |
|---|---|
| `npm run preflight` | Check that everything is ready |
| `npm run setup:keycloak` | Start Keycloak |
| `npm run dev` | Start the broker and the gateway |
| `npm run proofs` | Run the three security proofs |
| `npm run audit:verify` | Check the audit log |
| `npm test` | Run the automated tests |
