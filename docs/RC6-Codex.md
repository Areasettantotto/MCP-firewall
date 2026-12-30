# RC6 — Native MCP client integration, starting with Codex CLI

Implementation plan against [v0.5.0-rc.5.3](https://github.com/Areasettantotto/MCP-firewall/tree/v0.5.0-rc.5.3) (`002b604`). The [operator guide](RC6-Codex-Operator.md) covers the mock, Time and Filesystem bridge profiles. RC5 clients remain usable throughout the rollout.

## Decision and scope

Ship one versioned Node stdio server in this repository. Codex launches it as an MCP server. It acts as an authenticated SSE client to the existing proxy. This promotes the successful local Time and Filesystem trials into supported code, independent of ignored scripts, test helpers and Git bundles. Preserve the existing SSE endpoint and dashboard clients. [Codex MCP configuration](https://developers.openai.com/codex/mcp/) supports stdio and Streamable HTTP. Using stdio first avoids a new listening port or a second HTTP protocol implementation. Evaluate Streamable HTTP and other clients separately.

One agent process connects to one proxy session with one explicitly selected profile. The operator starts the proxy and selects the downstream. Never switch profiles based on a prompt or on discovery. No arbitrary commands, remote hosts, direct downstream fallback, host browsing, real documents, automatic grants or model API calls in the connector. The firewall governs calls through this connection. An agent's shell, network, other MCP servers and direct access to local files remain outside that boundary. Only use synthetic data. Approved results can enter the agent's model context.

## Operator experience

1. Start the existing adapter and dashboard. Keep the existing memory or Supabase store. For Filesystem use the [isolated launcher](../scripts/rc43/README.md#interactive-pilot) and verify the collection and revision. Require separate client and approval credentials for every agent session, including mock. Keep the existing standalone keyless loopback mock demo available.
2. Run `npm run agent:check -- --profile time` to validate configuration, connection and the complete catalog. No tool invocation or policy change. Report only readiness, profile, tool count and a safe failure category. Readiness does not imply a policy grant.
3. Run `npm run agent:codex -- --profile time`. Use a locally installed Codex CLI, absolute executable paths and an argument vector. Use temporary session settings and a private empty working directory. Do not fetch executables, modify global configuration or relax Codex approvals. Fail on conflicting server registration. Provide a reviewed optional registration example separately.
4. A Codex prompt authorizes the client to send a request. The proxy still evaluates every request. Pending ASK decisions stay in the dashboard or existing supported operator channels. Closing the agent ends its own session. The operator owns proxy shutdown and Docker recovery.
5. Roll back by exiting the agent and removing any opt-in registration. Existing clients, policies, Docker receipts and credentials stay intact.

## Profiles and acceptance examples

| Profile | Public tools | Rules and regression examples |
| --- | --- | --- |
| mock | `verifica_stato_ordine`, `cancella_ordine` | Preserve exact and wildcard precedence, existing limits, supported Telegram approvals and order validation. Verify status for ORD-101, refuse cancellation and confirm unchanged state. |
| time | `time__get_current_time`, `time__convert_time` | Exact rules only. Exercise Rome, UTC to Tokyo, rejection, BLOCK and 90-second expiry. Validate structured responses. |
| filesystem | `filesystem__list_directory`, `filesystem__read_text_file` | Exact grants. Demo listing may use ALLOW. Every read and both custom collection operations require ASK. Preserve the trial's read subset (guida.md and righe.txt) by default. For lab collections require an explicit operator-selected alias subset. The proxy independently validates membership. |

The Filesystem profile matches the demo by default. For lab publications, require `--collection`, `--revision` and one or more `--allow-read` flags. Verify the expected publication on authenticated SSE startup.

The examples describe test policies. Launching the connector never seeds grants. A narrower read subset does not hide names or sizes from an authorized list. Display that distinction during setup. In demo-v1 approve guida.md, reject righe.txt and confirm no bytes are returned on denial. Repeat with lab-orders A and B sharing an alias. An approval from A cannot serve B. Stop the old session before attaching to a replacement.

## Protocol and trust boundaries

- Implement under `packages/agent-bridge` with the project's pinned MCP SDK and shared, side-effect-free public contracts. Keep the proxy's policy engine, rate counters, approval revalidation, dispatch and audit authoritative. Do not import proxy startup modules. Keep Docker builds and workspace lockfiles consistent if adding a workspace.
- Use one fixed loopback origin, initially `http://127.0.0.1:3001`. Accept only the expected SSE and message paths and a validated session ID. Reject redirects and unexpected event endpoints before sending credentials, including same-origin admin paths. Authenticate both legs of the SSE exchange. Do not rely on the current test client to enforce this. Trust the local operator and host. Loopback alone does not authenticate a process occupying the port.
- The bridge consumes only a dedicated client credential from an operator-controlled private source outside the checkout. Never read the full project .env in the bridge. Keep approval, Telegram and Supabase secrets out of the launcher child environment. No bearer values in prompts, argv, checked-in config, protocol errors or diagnostics. Restrict local file permissions and reject symlinks. Same-user shell access is not a security boundary. Do not claim agent identity from an MCP client name.
- Expose only tools/list and tools/call after initialization. Pin profile-specific tool names, descriptions and schemas locally. Reject missing, duplicate, extra, paginated or incompatible catalogs and invalidate on drift. Validate inputs and project only expected output types and sizes. Preserve empty text, CRLF and valid UTF-8. Treat document text as untrusted data. Do not forward instructions, links, embedded resources or arbitrary metadata supplied by servers.
- Reserve stdout for MCP frames. Bound frame sizes and concurrency. Keep stderr minimal. No automatic retry of calls, no replay after reconnect and no cache of approvals or documents. Set startup budget 20 s and a tool budget longer than approval plus downstream timeout and transport margin. Proposed defaults 110 s bridge and 120 s Codex for a 10 s downstream. For the supported 60 s maximum use 160 s and 170 s. The current launcher fixes all profiles at the conservative 160 s and 170 s budgets. Reject incompatible settings. The firewall's 90 s timer is unchanged.
- Propagate cancellation, EOF and transport failure. RC6.1 extended the Filesystem disconnect binding to mock and Time. Reject late decisions and revoke pending work before dispatch. Test two concurrent clients and a disconnect racing approval. Cancellation cannot undo an operation already dispatched. Never retry an uncertain outcome.
- Map known failures to fixed, non-sensitive client messages. Keep operator reasons, paths, request bodies, tokens and raw exceptions private. Distinguish client cancellation before the proxy from proxy audit events. In the Italian dashboard distinguish “Rifiutata”, “Bloccata”, “Scaduta” and “Errore tecnico” using existing decision and rejection signals. Preserve existing audit redaction, API compatibility, summaries and storage. No Filesystem reason field. Avoid unverified client attribution.

## Docker lifecycle

The connector has no Docker socket, launcher API or cleanup privileges. Mock and Time need no Docker. Keep the RC5.5.3 launcher and private receipts under operator control, outside temporary checkouts. Preserve non-root isolation, read-only mounts, offline document server, separate proxy and local HTTP binding. End the Codex session before stopping the launcher with Ctrl+C.

Test ordinary shutdown and interruption during startup. Confirm immediate scoped cleanup, two receipts for a full session and recovery at the next interactive start. Separately test the explicit `node scripts/rc55/interactive.mjs --restart-desktop` maintenance path with other workloads stopped. No background service or implicit restart. Only verified session records may be removed. Unknown or ambiguous records must stop cleanup. Compare full protected build IDs, pre-existing container and image IDs and volume names. Allow the pinned base on first use. Never prune shared cache. Require seven observations in three views over at least 120 seconds after the last restart, and zero receipts for the verified session. On the operator's Mac preserve docker/8.2 and all seven existing volumes. Do not hard-code that inventory for other installations.

## Delivery and release gates

Use the [RC6 release checklist](RC6-Validation.md) to record local and hosted evidence separately.

| Milestone | Deliverable | Exit condition |
| --- | --- | --- |
| RC6.1 | Shared contracts, profile selection, authenticated stdio bridge and check command, starting with mock | Real SDK client completes mock calls through the proxy. Reject wrong credentials, wrong profile, redirect, catalog drift and malformed input. No side effects on discovery. |
| RC6.2 | Codex CLI session launcher, Time and cancellation across adapters | Run the five Time scenarios through Codex. Demonstrate denial before dispatch, single dispatch on approval and no stale pending requests after EOF. |
| RC6.3 | Filesystem demo and operator-selected synthetic collections | Validate list, approved and refused reads, alias restrictions, revocation, A to B to demo, and isolation under two clients. |
| RC6.4 | Italian dashboard outcomes and sanitized diagnostics | Distinguish rejection from execution failure, verify old audit rows and assert no sensitive fixtures appear in errors, logs or summaries. |
| RC6.5 | Security review, compatibility and release rehearsal | Preserve the 140-test baseline, add transport and lifecycle cases, run audits, build, CI, Filesystem Isolation and CodeQL. Repeat real Codex and macOS restart tests on the candidate. |

CI uses a deterministic MCP client with no paid Codex account or model calls. Compare direct SSE and stdio behavior for the same policies. Record tested CLI version and redacted outcomes separately for real Codex. Update README, CONTRIBUTING and SECURITY alongside the shipped interface. Keep the MIT license unchanged unless licensing changes. Proposed release tag `v0.6.0-rc.6` after review and successful main CI.
