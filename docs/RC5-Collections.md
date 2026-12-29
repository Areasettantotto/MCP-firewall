# RC5 — Operator-published synthetic collections

Based on `v0.4.0-rc.4` (`bfb6ac9`). RC5.1 implements offline validation only. RC5.2 adds isolated publication and the mandatory approval checks needed to serve it. RC5.3 integrates the dashboard with the running proxy. RC5.4 adds lifecycle checks. RC5.5 covers the release decision. The public documentation stays in English and the operator UI in Italian.

## Decision and user outcome

An operator can rehearse a document approval flow using a new set of synthetic text documents without editing proxy source. A client can request a list and a single approved read. The operator can replace the collection by stopping the launcher and publishing a new revision. The same alias in two revisions may refer to different text. Approval for the first must never authorize the second.

This is the next part of the [RC4 snapshot proposal](RC4-Filesystem-Adapter.md). RC4.5 derives the same four fixtures independently in the host launcher and proxy. RC5 adds an explicit, optional snapshot input to the existing Filesystem adapter. Keep one adapter and one collection per process. No routing across adapters, hot reload, writes, arbitrary MCP executables, HTTP uploads, real data or host directory browsing. Keep the existing repository, Docker privilege separation and [security policy](../SECURITY.md).

## Compatibility contract

| Startup choice | Behavior that must remain available |
| --- | --- |
| Default or mock | Existing tools, wildcard precedence, loopback demo exception, order approvals and Telegram. No Docker or collection required. |
| Time | Existing two tools, validators, exact rules, separate credentials, timeouts and dashboard approvals. No Docker or collection required. |
| Filesystem with existing launcher commands | Use the four built-in documents in `demo-v1`. Exact ALLOW or ASK for list, exact ASK for read. Preserve RC4 standalone and full validation commands. |
| Filesystem with explicit custom publication | Same two tool names, argument schemas and successful response shapes. Require exact ASK for both list and read. All other outcomes block. |

Do not register a fourth adapter. An invalid custom publication must stop startup without selecting the demo. Other adapters must never parse a collection. Preserve bearer separation, origin checks, loopback publication, SSE session isolation, Supabase RLS and operator permissions. No new grants, dashboard secrets, database tables or migrations planned.

## RC5.1 — Offline publication contract

The offline validator runs on the host. Run from the checkout. The shell supplies one explicit JSON stream on standard input. The publisher accepts no source paths, directory mappings, URLs or archive members. This narrows the original RC4 folder importer proposal and avoids opening files selected by input fields.

```sh
node scripts/rc51/collection.mjs --check < scripts/rc51/synthetic.json
```

Example input for the first acceptance test

```json
{
  "schema": 1,
  "collection": "lab-orders",
  "documents": [
    { "file_id": "guida.md", "text": "# Prova\nOrdine sintetico 42.\n" },
    { "file_id": "vuoto.txt", "text": "" }
  ]
}
```

- Bound the raw stream to 8 MiB before parsing. Use the literal integer token `1` for the schema. Reject a leading BOM, malformed UTF-8, duplicate object keys before conversion to plain objects, trailing data, invalid Unicode, unknown fields and unsupported versions. Use a strict, bounded parser with the fixed nesting depth of the example. Do not convert numbers or booleans to strings.
- Collection IDs match `^lab-[a-z0-9][a-z0-9-]{0,26}$`. Reserve `demo-v1` for the built-in mode. Treat IDs and aliases as public labels. Follow RC4 alias rules exactly, including one lowercase .txt or .md extension, no path syntax, no decoding and no normalization.
- Reuse the checks in `packages/proxy/src/adapters/filesystem-contract.js`. Require 1–100 unique documents, each at most 65,536 UTF-8 bytes and together at most 4 MiB. Preserve empty text, accents, CRLF and final newlines. Reject NUL. The raw input cap also applies to escaped JSON.
- Sort by ASCII alias. Derive internal names by index and compute each byte length and SHA-256 from the exact decoded text. Compute the fingerprint as lowercase SHA-256 hex of the UTF-8 bytes of compact JSON.stringify output. Use the ordered object `{schema,collection,documents}` with entries `{file_id,bytes,sha256}` in that key order, lowercase hex digests and no trailing newline. Exclude the activation UUID so dry run and publication agree. The dry run emits only the public collection ID, count, byte totals and a local fingerprint for comparison. No Docker, network, persistent output, document text or stack traces. Return nonzero on any invalid record.
- A parser cannot establish that input is synthetic. Require operator review of the source and explicit confirmation of the computed fingerprint before publishing. The fingerprint identifies the reviewed snapshot, never grants access and is not an authentication mechanism.

## RC5.2 — Isolated publication and startup

Explicit launch after review

```sh
node scripts/rc41/run.mjs --serve-collection --expect "$REVIEWED_FINGERPRINT" < /path/to/synthetic.json
```

Set REVIEWED_FINGERPRINT to the dry-run fingerprint. The launcher must check the input again, compare fingerprints before any Docker action, and publish the same in-memory bytes it checked. Never reopen the source. Keep document contents out of argv, environment variables, build contexts, images and reports. Only the local fingerprint is passed as a command argument. Unset or malformed fingerprints must stop publication. Generate a fresh UUID on every activation, even for identical documents.

1. Use the existing pinned Node image, locked server and two fixed runtime profiles. Allocate a run-owned volume and copy only generated names and reviewed bytes through the disposable publisher's stdin. Make the publisher exit before starting the server. No source bind mounts. Check exact inventory, types, link counts, sizes and byte digests with the isolated read-only probe. Reject any discrepancy before exposing HTTP. No partial activation.
2. Keep the server offline, non-root and read-only with only its data volume. Keep the proxy at UID 10001, zero mounts and loopback HTTP. Only the host launcher operates Docker. Preserve resource limits, capability restrictions and both runtime probes. The launcher, Docker administrators and publisher remain trusted. The server sees all published documents. A shared client key does not identify a person.
3. Replace the fixed fixture assumption in `isolated.ts` and `adapters/filesystem.ts` only for explicit custom mode. Pass metadata through the launcher's existing private stdin bootstrap before joining the MCP pipes. Keep the 16 KiB settings limit. For custom mode add a strict settings discriminator and expected fingerprint. Follow the settings line with one newline-delimited JSON manifest frame bounded to 32 KiB. Recompute the fingerprint and compare it with the expected value. Include only version, collection, revision and ordered alias/size/digest entries. Derive internal names again in the proxy. Reject extra frames, unknown fields, missing entries, inconsistent IDs, invalid digests or excess bytes. Test fragmented and coalesced reads. No manifest in environment variables.
4. Require a fixed acknowledgement line from the isolated proxy on its private stderr within the 15-second bootstrap deadline after validation of both frames, before connecting downstream stdout to proxy stdin. Keep this line distinct from the existing HTTP readiness message. Never let MCP messages supply bootstrap data. Retain the single-frame demo path. Clear credential buffers on success and failure. Require the existing catalog check before listening.
5. Freeze a private copy of the validated metadata for the lifetime of the adapter. Keep data only in the temporary volume and short-lived publication buffers. No persistent catalog, new storage service or source paths in reports. Failure during launch must close pipes and attempt run-scoped cleanup.

## RC5.3 — Authorization and dashboard

The dashboard gets a minimal active publication from the administrative `GET /api/runtime` endpoint. It matches pending rows to that revision and sends the displayed fields in `review` with each custom approval. An absent or mismatched confirmation cannot claim a custom approval. A rejection can still close a request. The proxy remains authoritative for the request lifetime, current policy and document binding.

The existing policies are keyed by tool, not collection. In particular a demo list ALLOW could disclose a new collection's aliases. Apply a stricter check inside the custom adapter before any lookup or downstream call. A matching rule must be exact and ASK. Block ALLOW instead of silently turning it into ASK. An existing exact ASK can initiate a new review, never authorize execution by itself.

| Call | Approved public input | Pending data | Result after approval |
| --- | --- | --- | --- |
| `filesystem__list_directory` | Empty object or omitted arguments | Collection and revision | Sorted public aliases and byte sizes |
| `filesystem__read_text_file` | Exactly one `file_id` | Collection, revision, alias and byte count | Verified text for one entry |

- Preserve the process-wide 120 requests/minute budget before validation, per-tool sliding windows, five pending reviews, two concurrent dispatches, 90-second deadline, downstream timeout and 512 KiB MCP frame bound. Charge each applicable budget once. No downstream calls for a failed authorization.
- Keep full binding in memory only. Bind the operator decision to request, session cancellation, generation, collection, revision, tool, exact entry and policy snapshot. Re-read policy on approval and use the existing unchanged-approval check. Recheck lifetime and binding before dispatch and before returning data. No retry or fallback. The policy read and dispatch are still separate operations.
- Extend the dashboard's strict `demo-v1` check to accept the validated custom ID grammar. Show the collection and revision for both operations, and alias and size for reads. Disable approval for invalid metadata. Explain the stricter custom list restriction in the policy editor without changing demo rules. No HTML rendering or document preview.
- Preserve atomic decision claiming, cancellation and pending-row clearing. No Telegram decisions or document identifiers in notifications. Keep Filesystem audit arguments empty, sanitize errors and never persist contents, internal names, digests or rejection reasons in audit or pending rows.
- Require the exact directory set and verify the full read response, byte count and digest before returning any bytes. Catalog change, transport loss, timeout or mismatch invalidates the connection and cancels pending calls. Health must become unavailable or the launcher must stop.

## RC5.4 — Lifecycle and regression tests

Run `bash scripts/validate-rc54.sh` locally. CI runs the Docker portion with `node scripts/rc41/run.mjs --verify-lifecycle`. The two reviewed fixtures share a collection ID and public aliases but have different content and lengths. Every phase gets new keys, revision, volume, network, containers and images. A stale decision is submitted using the new administrator credentials to check the binding independently of key rotation.

Build references stay in launcher memory through A, B and the demo. Matching completed records are removed after export. Each teardown checks the default view and verified local builders, including three consecutive clean observations. The script also checks the final printed history before reporting success.

| Scenario | Required evidence |
| --- | --- |
| Offline input | Accept the example, empty files, accents and exact boundaries. Reject boundary + 1, duplicates, malformed input, path-like aliases and changed fingerprint. No Docker call on failure. |
| Bootstrap and isolation | Reject forged or oversized metadata, inconsistent revisions and modified volume contents. Verify no host paths, credentials or Docker socket in either runtime. |
| Permissions | Missing, disabled, wildcard, BLOCK and ALLOW cannot dispatch either custom tool. Exact ASK succeeds once. Reject, timeout, policy edit, cancellation, duplicate decision and stale revision dispatch zero calls. |
| Replacement | Start A, request a read, stop A, start B with the same alias and different bytes. The old decision fails. A new review delivers only B. Returning to the demo requires a fresh revision. |
| Privacy | Use synthetic sentinel strings to check logs, pending rows, audit, Telegram, health, reports and image metadata. Verify two SSE sessions cannot receive each other's results. |
| Cleanup | Cover success, partial build, failed publication, SIGINT and SIGTERM. Preserve pre-existing volumes, images, unrelated history and build cache. History deletion uses only verified current build refs. No global prune. |
| Regression | Keep all 82 RC4 regression cases, both official Time tests, production build, both npm audits and real Docker validation of the four demo files. Run mock and Time without Docker. |

## RC5.5 — Release decision and rollback

Follow the [release checklist](RC5-Release.md). The explicit macOS restart check compares the active view and the two local builder views before and after restart. It never uses an old report as deletion authority. With RC5.5.1 recovery enabled, the launcher passes the current references in memory. A single removal of confirmed records requires another restart and at least 120 seconds of clean observations. Investigate any remaining IDs locally. The check is separate from Linux CI.

Run the new synthetic scenario on macOS and Linux CI with temporary credentials. Require the demo and custom flows, dependency checks, CodeQL and post-merge CI. Record actual results separately from this proposal. No production documents or real service credentials in tests. A clean local run cannot replace remote checks.

Rollback the pilot by stopping the launcher, confirming cleanup and restarting the existing demo command. If code rollback is required, redeploy the reviewed RC4 tag. Recheck the demo policies and issue fresh approvals. An interrupted daemon may leave resources behind. Inspect only the affected run label. Never remove unrelated resources.
