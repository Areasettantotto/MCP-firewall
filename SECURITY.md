# Security policy

The current preview on `main` is the only supported line. Fixes target the latest revision. This project is intended for evaluation with synthetic data.

## Reporting a vulnerability

If **Security → Report a vulnerability** is available on GitHub, use that private channel. Otherwise, ask the maintainer for a private reporting channel in a generic issue without disclosing any vulnerability details. Wait for a private channel before sending a report.

Include the affected revision, a minimal reproduction with synthetic data, expected and actual behavior, and likely impact. Remove tokens, personal information and private infrastructure details. Coordinate disclosure with the maintainer. Never post sensitive details in public issues, discussions or pull requests.

## Trust boundaries

- The proxy checks routed tool calls. Direct access to a downstream system bypasses its policies. The mock catalog is checked at startup. MCP Time exposes two locally defined tools, requires separate client and approval credentials, and accepts only exact policy grants. Time approvals use the dashboard. The Python process runs under the proxy user with a cleared environment. It still has that user's filesystem and network permissions. Protect the virtual environment and use a dedicated low-privilege account. Only install trusted dependencies.
- The unauthenticated demo trusts local processes. Keep it on loopback without integrations and avoid port forwarding. Use a trusted machine and synthetic data only. Production, Telegram and Supabase each require two distinct keys.
- A client key grants access to the MCP session endpoints. The approval key permits proxy administration, including decisions. In Supabase mode, policy administration and dashboard reads require a separate authenticated operator with the `firewall_admin` app metadata flag under RLS.
- The dashboard and its scripts can access the approval key stored in the tab. Use trusted devices and origins. Clear session storage when finished. Protect the bot token and the configured private Telegram account. Anyone controlling that account can decide requests sent there.
- Keep secrets out of source control, browser environment variables, images and logs. Rotate exposed credentials at their issuer, replace local copies and restart affected services. Never distribute a Supabase service role key to clients.
- Restrict network access and terminate TLS before exposing authenticated HTTP. Set the exact browser origin. Use a single proxy instance and review broad wildcard rules.

## Local agent bridge

Use only a trusted local proxy on `127.0.0.1:3001`. The bridge requires the authenticated proxy's `X-MCP-Firewall-Auth: client` response on both SSE and POST. This distinguishes the keyless demo and older builds. A process occupying the port can impersonate the proxy and receive the client key. Protect the host and verify the listener before starting the bridge. The client name does not prove agent identity.

The bridge reads one private client key from `MCP_AGENT_KEY_FILE`. The file and its immediate parent must belong to the current user with no group or other access. Use modes 600 and 700 respectively. Symlinks and multiply linked files are rejected. Never pass the project environment, approval key, bot token or database secrets to an agent. Same-user shell access can still expose credentials. The firewall covers only calls sent through the proxy. The agent's shell, network, other servers and direct file access are outside its scope. Approved output can reach a model.

All bridge profiles accept only the pinned SSE and session paths. Redirects, catalog changes and unsolicited server requests end the connection. Discovery and input validation precede dispatch. The proxy retains authority over policies, limits, review, execution and audit. Closing an SSE session cancels its pending requests on all adapters. A disconnect cannot undo a dispatched operation. Inspect the audit log before deciding how to handle an uncertain result. The bridge never reconnects or replays calls automatically.

### Codex validation on Docker Desktop

The macOS host launcher records each Codex lifecycle build in the existing private journal under `~/.mcp-firewall-builds`. A full run adds six receipts. Protect that directory like the operator account. Each receipt binds a full BuildKit ID and expected local name to the engine and builder. Short IDs, a history difference or a matching project name alone cannot authorize recovery. A mirror may display the Git origin or a blank name. Recovery requires the exact local name and completed state on the issuing builder.

The next Codex or interactive launch checks for returning records. A separate [maintenance check](docs/RC6-Validation.md) can restart Docker Desktop and clear verified receipts. A restart affects all local projects. Never use global prune to reconcile a history mismatch.

### Codex sessions

Only use a trusted installation, PATH and Codex home. The launcher resolves a local executable outside the checkout, checks the selected server name against the CLI inventory and starts an independent read-only session in a private directory. It passes a limited environment for account location, locale, terminal and executable search plus the path to the dedicated client key. It never forwards the project's service credentials or Node preload options. Keep the key file outside any workspace the agent can edit.

The launcher does not isolate other registrations, plugins, hooks or instructions in the trusted Codex configuration. Review them before use. The CLI may store normal session history. Only use synthetic requests. The launcher supplies no initial prompt, changes no global registration and never grants or approves a tool. Time arguments, output zones and structured fields are validated independently in the bridge. Only the operator can grant Time access through the proxy's exact rules.

### Filesystem bridge

The bridge sends its expected publication in the `X-MCP-Firewall-Snapshot` header on authenticated SSE startup. The proxy acknowledges a match with a fixed value. Mismatches fail before session creation. The bridge refuses older proxies without that acknowledgment. The default matches only the built-in demo. A lab match requires both the collection and a fresh revision UUID. The proxy serves one immutable publication for its lifetime. Replacing it closes the connection and requires a new session.

Alias selection restricts reads through this bridge. Other authenticated clients remain subject to the proxy's own controls. An authorized listing includes every alias and byte count. Keep identifiers synthetic. The bridge validates the listing and returns only a single text block for approved reads. It rejects malformed Unicode, embedded NULs, mixed content and text over 64 KiB. Filesystem SSE frames allow up to 388 KiB for JSON escaping. Incoming stdio frames remain capped at 64 KiB. Text is untrusted and may contain instructions. Neither the bridge nor the Codex session launcher receives Docker control or a dashboard credential from this integration.

## Filesystem pilot

The [RC4.5 launcher](scripts/rc43/README.md) is for local synthetic data only. The server sees a read-only volume. Only the host launcher handles Docker. The Filesystem proxy runs separately as UID 10001 without mounts. Its dedicated bridge permits outbound networking. Use a trusted local Docker engine with no unauthenticated TCP daemon. The Filesystem server remains offline. The adapter exposes two operations, rejects wildcard grants and treats an exact read ALLOW as BLOCK. Pending reviews contain only public metadata. No file contents or internal names belong in logs, review rows or Telegram. Never publish personal files or credentials.

## Offline collection validation

The [RC5.1 validator](scripts/rc51/collection.mjs) reads a bounded JSON stream from standard input. It accepts document text directly and does not resolve source paths or fetch URLs. Use synthetic data reviewed by the operator. Even a valid document can contain secrets or misleading instructions. Treat all text as untrusted. Keep collection IDs and aliases non-sensitive.

The summary includes a deterministic fingerprint that can reveal when two collections match. Keep it local. It provides no proof of origin, approval or permission to publish. Validation leaves the active adapter, document set and access policies unchanged. Do not send private inputs or fingerprints in public bug reports.

## Isolated publication

The dashboard rejects redirects on proxy administration requests. Configure the final proxy URL directly. Malformed administrative JSON and oversized requests receive fixed error responses to avoid exposing request fragments.

The dashboard reads adapter readiness from `GET /api/runtime` under the same administration controls as decisions. Only a ready Filesystem adapter returns the collection ID, revision and document count. Public health reports availability alone. Supabase queue reads still use RLS.

For custom approvals, the decision body must include a strict `review` object containing `tool_name`, `collection` and `revision`, plus `file_id` and `bytes` for reads. The proxy compares these fields with the pending request before claiming it. Invalid payloads return 400. A missing custom confirmation, mismatch or expired request returns 409. Rejection remains possible without confirmation. This protects against stale displays and does not replace custody of the approval key. Legacy demo decisions remain supported.

Filesystem sessions cancel pending calls on disconnect. The proxy invalidates document bindings before draining SSE on shutdown. Replacement uses a new process and revision. Only the automated lifecycle test uses the second pinned synthetic fixture.

Build history cleanup uses full BuildKit references from fresh host metadata, a matching context name and completed status. The launcher checks the engine identity for local aliases. It never uses name, age or a past report alone as deletion authority. A missing reference, daemon outage or forced termination may require manual inspection. Never run a global prune for this pilot.

The optional RC5.5 release check restarts Docker Desktop only on explicit operator request. It checks local engine identity and compares inventories in memory. The check cannot prevent other software from starting work concurrently. Reserve a maintenance window and investigate a changed inventory before retrying. The default restart check only observes history after restart.

RC5.5.1 adds an explicit `--recover-builds` option. The trusted launcher sends six fresh BuildKit references and their expected names through a private pipe after the lifecycle checks. The verifier binds them to the initial local engine and issuing builder, excludes pre-existing IDs, and requires a completed record with the exact local name on that builder. A blank name or matching repository URL in another view can only corroborate the ID. An unrelated record, a changed inventory or a conflicting observation stops recovery. A single targeted removal may trigger one additional restart. The final observation window is read-only. No receipts are loaded from disk and no global prune is performed.

Review every synthetic document before using `--serve-collection`. The process checks the expected fingerprint before Docker access. A disposable writer publishes generated filenames into a new volume. The launcher verifies byte lengths, digests and mount flags and the proxy verifies its separate metadata frame before MCP traffic is connected. The isolated server can see the entire collection. Every holder of the client key can request a review. Listing and reading both require exact ASK rules on custom collections. No ALLOW rule from the demo grants access. Stop the launcher before replacing a snapshot. A forced termination or Docker outage can leave a volume behind. Check the printed run label before any recovery.

## Limitations

Approval revalidation cannot make a database read and tool dispatch atomic. A change after the final read may be missed. Human consent is separate from execution success. Retries can repeat side effects. Rate limits and pending requests are process-local.

The audit is best effort. New entries omit raw errors and free-form parameters. Telegram receives recognized mock tool names, demo order IDs, approval identifiers, outcomes and aggregate statistics. Mock and Time requests may contain full pending arguments in the dashboard and, if enabled, Supabase. Filesystem requests use the limited projection described above. Successful finalization clears the arguments and reason from the pending row. Old records, backups and previously sent messages are outside this cleanup. Mock and Time callers may receive a refusal reason. Restrict access, define retention and avoid real secrets in tools. See the [README](README.md) for configuration, default denial and approval semantics.
