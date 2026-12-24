# Contributing

Bug reports, fixes and test results from other IIQ versions are welcome.

## Set up

```bash
npm install
npm run typecheck
npm test
```

These need no IIQ system: the tests use a small fake one. The plugin build and the live tests need your own IIQ. See the [setup guide](docs/SETUP_AND_DEPLOYMENT.md).

## Rules

- **Stay read-only.** No tool or endpoint may change IIQ.
- **Return named fields only.** Never pass a raw IIQ object through.
- **Never commit** credentials, SailPoint jars, or real identity data. Use invented names in tests and docs.
- **Say what you tested.** Name the IIQ version in your pull request.

## Add an MCP tool

1. Add the method and its types to `src/iiq/iiq-port.ts`.
2. Implement it in `iiq-client.ts` (SCIM) or `diagnostics-client.ts` (plugin). For SCIM searches, use `buildFilter`, and never join strings.
3. List the output fields in `projections.ts`.
4. Create `src/mcp/tools/<tool-name>.ts`. Validate every input with Zod, set `annotations: readOnly`, and wrap the work in `run`, which handles errors and logging.
5. Register it in `src/mcp/server.ts`.
6. Test the output, the rejected inputs, and that extra IIQ fields are dropped.
7. Add a live check to `scripts/smoke-phase1.ts` or `smoke-phase2.ts`.
8. Document it in `docs/TOOLS_AND_API_REFERENCE.md`.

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
- [ ] The docs match the change

Report security problems privately through the repository's **Security** tab, not in a public issue.
