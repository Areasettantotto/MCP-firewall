# Contributing

Use Node.js 22.11 or later and npm. From the repository root, install the locked workspaces with `npm ci`, then run `npm run dev`. Open the [dashboard](http://localhost:3000) and run `npm run demo` in another terminal. Use a fresh checkout without credentials for the loopback demo.

## Before opening a pull request

- Keep changes focused. Use strict TypeScript, ESM imports, two-space indentation and the existing workspace boundaries. Keep the UI in Italian and public documentation in English.
- Add deterministic regression tests for changed behavior. Use synthetic fixtures, local doubles and temporary databases. Do not rely on personal environment files or live services.
- For authorization changes, cover both allowed and denied calls. Check downstream effects, races, cancellation and audit outcomes. Keep privileged credentials server-side and preserve Supabase RLS.
- Run `npm test`, `npm run build` and `git diff --check`. The service and dashboard builds include type checking. There is no separate lint script.
- Update the README and environment example for changes to configuration, behavior or migration steps. Include the lockfile when dependencies change. Keep generated output and secrets out of commits.

## Agent bridge changes

Run `npm run build:services` followed by `node --test tests/agent-bridge.test.mjs tests/agent-loopback.test.mjs tests/agent-codex.test.mjs tests/agent-filesystem.test.mjs`. All four files also run under `npm test`. The first uses a real SDK stdio client, SDK SSE framing, the proxy invocation path and a synthetic mock with an in-memory HTTP double. The second uses real loopback HTTP on ephemeral ports with disposable keys and test-only port mapping. The third covers launcher isolation, cancellation and Time contracts. The fourth checks Filesystem binding, limits, content projection and inventory comparison. None requires an installed Codex CLI, a user configuration file or Docker.

For the opt-in live check, install the pinned Time server, make the trusted Codex CLI available on PATH and run `node --test tests/codex-time-live.mjs`. Allow at least 90 seconds for a real approval expiry. This test uses the CLI's experimental app-server stdio protocol, a temporary Codex home, an ephemeral thread and a disposable authenticated proxy. It calls MCP directly without a model turn. Only the test controls temporary rules and approval decisions. Record the CLI version, five outcomes and test counts. Never include full CLI inventory or local credentials in reports.

Use the [RC6 validation checklist](docs/RC6-Validation.md) for release candidates. The regular CI jobs remain independent of Codex credentials and Docker Desktop. Test release changes with the full suite, including dashboard projections and simulated late BuildKit records. Record the revision and any uncommitted changes alongside results.

For the opt-in RC6.3 check, start Docker and put a trusted Codex CLI on PATH. From the `MCP-firewall` checkout run `bash scripts/validate-rc63.sh`. This runs the regular suite and then `node scripts/rc41/run.mjs --verify-lifecycle --codex`. The latter adds real Codex calls to the existing isolated A → B → demo lifecycle, using temporary credentials, an empty Codex home per phase and test-only port mapping. Only the pinned fixtures are eligible for automatic decisions. No model turn, persistent registration, daemon restart or global prune is involved.

Check listing, selected and excluded aliases, approved and denied reads, revocation, stale revisions, simultaneous sessions and disconnects. Require six scoped build removals and matching inventories. Only the pinned base image may be added on first use. A failed check is a reason to inspect the local result, never permission to delete other resources. Keep host identifiers, full CLI inventories, document bytes and credentials out of reports.

Keep public contracts free of startup side effects. Keep URL selection, credentials and approval controls out of model arguments. Test both authenticated requests, keyless refusal, catalog drift, rejection, malformed frames, redaction, simultaneous sessions and disconnect before approval. Compare direct SSE and stdio outcomes. Keep bridge sources out of the proxy image and run `npm run build:proxy` for its service build. See the [RC6 plan](docs/RC6-Codex.md) for the later live checks.

## Collection validator changes

Run `bash scripts/validate-rc51.sh` after installing the locked dependencies. Keep this check offline and independent of Docker, Python services and credentials. Use only reviewed synthetic fixtures. Cover escaped duplicate keys, byte boundaries, invalid Unicode, output privacy and deterministic fingerprints. Review any change to the expected fingerprint against the [wire format](docs/RC5-Collections.md#rc51--offline-publication-contract) before updating the test vector. Keep private inputs and generated reports outside the commit.

For release preparation, follow the [RC5 checklist](docs/RC5-Release.md). The GitHub CI suite also runs the validator tests through `npm test`.

For publication changes run `bash scripts/validate-rc52.sh` from the checkout root. Test both the demo and the reviewed sample with temporary keys. Cover fingerprint mismatch before Docker access, frame boundaries, altered files, exact ASK grants and targeted cleanup. Keep local Docker identifiers out of the repository.

For dashboard and approval changes run `bash scripts/validate-rc53.sh` once. It includes RC5.2. Test the dashboard payload against the proxy schema, including stale revisions, altered metadata, replay and policy changes during review. Verify that only the administration endpoint reports the active collection.

Use `bash scripts/validate-rc54.sh` for lifecycle changes and full local regression. This single command covers the demo, both reviewed snapshots, two concurrent clients and interrupted approvals. Keep the original fingerprint and the replacement fingerprint independent. Test interrupted export, publication failure, delayed history and protected records without a Docker daemon using `node --test tests/rc54.test.mjs`.

Use `node --test tests/rc55.test.mjs` to test restart handling against Docker doubles. Cover the private pipe, substituted IDs, missing ownership, delayed records and a second recurrence. For the [RC5.5.1 recovery check](README.md#rc55--release-check-on-macos), reserve a maintenance window for up to two Desktop restarts and the final two-minute observation. Do not restart Docker in CI. Keep host identifiers and unredacted logs out of the PR.

## Pull request

Target `main`. Describe the problem, the change, validation results and any compatibility or security impact. Include screenshots for visible changes using synthetic data. Use the [security policy](SECURITY.md) for sensitive reports.

Contributions are submitted under the project's [MIT License](LICENSE). Respect third-party licenses and identify any new dependencies or assets.
