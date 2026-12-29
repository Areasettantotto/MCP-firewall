# MCP Firewall v0.5.0-rc.5

Release candidate for evaluation with reviewed synthetic documents. Base version `v0.4.0-rc.4`. This page describes the proposed release and its acceptance checks. Publication depends on the results for the actual Git revision.

## Release notes

- Validate synthetic text collections offline, review a deterministic fingerprint and publish the verified snapshot in a temporary Docker volume.
- Review the active collection, revision and document count from the Italian dashboard. A read also shows the public alias and byte count. Both custom operations require an exact ASK rule and a fresh approval.
- Cancel pending Filesystem calls on session closure or adapter shutdown. Reject stale approvals after a collection change, including when a public alias is reused.
- Remove temporary images and verified build records. A separate operator check verifies that cleanup survives a Docker Desktop restart.

The mock remains the default. MCP Time and the four-document Filesystem demo keep their existing startup commands. No new dependency, database migration, Supabase grant or environment variable is required. Deploy the proxy and dashboard together. Clients of the approval API must include the [review fields](../SECURITY.md#isolated-publication) for custom approvals. The MCP client interface is unchanged.

## Security review

| Boundary | Control and evidence |
| --- | --- |
| Input and bootstrap | The host validates an explicit bounded stream. The proxy checks the manifest, revision and fingerprint before MCP traffic. See `tests/rc51.test.mjs` and `tests/rc52.test.mjs`. |
| Isolation | The host controls Docker. The offline server reads only the new volume. The proxy has no mounts. Runtime probes check identities, permissions and the document set. |
| Decisions | A request must match an active revision, exact public metadata and the current policy. An approval can be claimed once. Filesystem decisions cannot come from Telegram. See `tests/filesystem.test.mjs` and `tests/rc53.test.mjs`. |
| Privacy | The public health check exposes availability alone. Administrative JSON errors use fixed responses. Dashboard administration requests reject redirects. The live test checks status codes, catalog, pending rows and audit output. |
| Replacement | The Docker test starts A, then B, then the demo. It checks interrupted approvals, key and revision changes, two sessions and replay rejection. See `tests/lifecycle-live.mjs`. |
| Cleanup | Full IDs from current build metadata and matching completed local names authorize removal. The Git origin and missing names only corroborate a mirror. Opt-in RC5.5.1 recovery allows one targeted batch for verified records from this run and requires a clean restart afterward. See `tests/rc54.test.mjs` and `tests/rc55.test.mjs`. |

Review the [trust boundaries and limitations](../SECURITY.md). A fingerprint cannot certify that content is safe or synthetic. Operators and Docker administrators remain trusted. The proxy bridge allows outbound traffic. Policy revalidation and dispatch are separate operations. The 512 KiB transport limit still applies to serialized responses, including JSON escaping. Audit persistence is best effort.

## Acceptance and rollout

1. From the `MCP-firewall` checkout, install locked dependencies and the [pinned Time server](../README.md#rc33-release-check). Review the file list and exclude private configurations, local recovery scripts, reports and build output.
2. On macOS, use a maintenance window with Docker Desktop already running. The [restart check](../README.md#rc55--release-check-on-macos) runs the full regression once. Require both npm audits, the Python dependency check, all tests, production build and all three isolated launches to succeed. Enable `--recover-builds` and confirm the protected history and inventories over at least 120 seconds after the final restart. Record the restart count and any recovered records without disclosing local IDs. A failed or interrupted check is incomplete.
3. Review the dashboard with synthetic data. Check the revision with an empty queue, review one request, reject another and confirm the audit omits document details.
4. Open a dedicated PR against `main`. Check the tested head SHA, both CI jobs (`verify` and `filesystem-isolation`), and the repository's CodeQL results for Actions and JavaScript/TypeScript. Investigate missing or failed checks. CI runs the Linux lifecycle test without restarting any service.
5. After review and merge, check CI on the actual merge commit and confirm the tag name is unused. Publish the annotated tag `v0.5.0-rc.5` on that commit only after the checks pass. Record the commit and check URLs with the release. Share summaries only.

## Rollback

Stop the launcher with Ctrl+C. Wait for cleanup and check the run label if interrupted. To return to the original collection, launch `node scripts/rc41/run.mjs --serve-firewall` with the reviewed configuration. Verify a fresh revision and recheck exact tool rules. A demo list ALLOW may become effective again. For a code rollback, redeploy both proxy and dashboard from `v0.4.0-rc.4` using the previous release process. Preserve the operator configuration and database, reconnect clients and request new approvals. Never replay pending decisions, move an existing tag or prune shared Docker resources.
