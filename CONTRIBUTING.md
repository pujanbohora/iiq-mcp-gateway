# Contributing

Bug reports, fixes and test results from other IIQ versions are welcome.

## Set up

```bash
npm install
npm run typecheck
npm test
```

These need no IIQ system: the tests use a small fake IIQ and a fake Keycloak that signs real tokens. The plugin build and the live tests need your own IIQ. See the [setup guide](docs/SETUP_AND_DEPLOYMENT.md).

## Rules

- **Stay read-only.** No tool or endpoint may change IIQ.
- **Return named fields only.** Never pass a raw IIQ object through.
- **Fail closed.** If a security step can't finish, the call must not run.
- **Never commit** credentials, SailPoint jars, or real identity data. Use invented names in tests and docs.
- **Say what you tested.** Name the IIQ version in your pull request.

## Add an MCP tool

1. Add the method and its types to `src/iiq/iiq-port.ts`.
2. Implement it in `iiq-client.ts` (SCIM) or `diagnostics-client.ts` (plugin). For SCIM searches, use `buildFilter`, and never join strings.
3. List the output fields in `projections.ts`.
4. Create `src/mcp/tools/<tool-name>.ts`. Validate every input with Zod, set `annotations: readOnly`, and wrap the work in `run`, which handles errors and logging.
5. Register it, and its input rules, in `src/mcp/server.ts`.
6. Add the operation to `src/broker/operations.ts` and `broker-client.ts`, with its scope and input limits.
7. Add the tool to `policies/policies.json`. Until then every call is denied, and a test fails.
8. If it can name or return a single identity, protect privileged ones: add it to `TARGETED` in `security/guard.ts` and to the target rule.
9. Test the output, the rejected inputs, and that extra IIQ fields are dropped.
10. Add a live check to `scripts/smoke-phase1.ts` or `smoke-phase2.ts`.
11. Document it in `docs/TOOLS_AND_API_REFERENCE.md`.

A new SCIM resource also needs its read right in `iiq-objects/capability-mcp-readonly.xml`.

## Add a plugin endpoint

1. Add the method to `AgentDiagnosticsResource.java` with `@GET` and `@RequiredRight(RIGHT)`. One test checks that every endpoint has the right; update its expected count.
2. Put the logic in its own class, without `ws.rs` imports, so the IIQ 9.0 build keeps working.
3. Copy out named fields, and pass free text through `SafeText`.
4. Add tests, including one that proves secrets don't appear.
5. Raise the version in `pom.xml` and `manifest.xml`, then build with `scripts/build-plugin.sh`.

## Before you open a pull request

- [ ] `npm run typecheck` and `npm test` pass
- [ ] `scripts/build-plugin.sh` passes, if you changed the plugin
- [ ] `npm run smoke:1` and `npm run smoke:2` pass, if you have an IIQ system
- [ ] `npm run proofs` passes, if you changed anything in `src/security` or `src/broker`
- [ ] The docs match the change

Report security problems privately through the repository's **Security** tab, not in a public issue.
