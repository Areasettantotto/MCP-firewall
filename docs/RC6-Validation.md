# RC6 release checklist

Record the branch, commit and working tree state with each run. Repeat the checks on the final candidate if its contents change. Keep host paths, credentials, document contents and raw diagnostics out of shared reports.

## Local checks

Use a trusted checkout named `MCP-firewall`, the locked npm dependencies, the pinned Python environment at `.venv-time`, a trusted Codex CLI on PATH and local Docker. Finish other builds first. The dependency audits require npm registry access. From the repository root, run `bash scripts/validate-rc65.sh`.

| Check | Evidence to retain |
| --- | --- |
| Dependencies | Filesystem pins, Python dependency consistency and both npm audits pass |
| Regression | All tests pass with no skips or cancellations, including the original RC5 suite |
| Build | Mock, proxy, bridge and Next.js production build succeed |
| Time | Direct checks pass. Codex exercises BLOCK, ALLOW, approval, refusal and actual 90-second expiry |
| Filesystem | CLI version, A → B → demo results, six records removed and inventory verified |

The real CLI tests use temporary homes and synthetic data without a model turn. Only the test controller decides the reviewed requests. The ordinary suite uses SDK clients for the mock and concurrent sessions. Review the [operator guide](RC6-Codex-Operator.md) for manual sessions and the [audit guide](RC6-Audit.md) for dashboard checks.

## macOS maintenance window

1. Check the baseline with `node scripts/rc55/interactive.mjs --check`. The Codex lifecycle adds six private receipts even when immediate cleanup succeeds. After startup interruption, retain any partial receipts. A subsequent launch can reconcile returning records by full ID.
2. Separately rehearse the [interactive pilot](../scripts/rc43/README.md#interactive-pilot) with synthetic documents. Stop a full session with Ctrl+C and confirm two additional receipts. Repeat with an interruption during startup. Check scoped cleanup and the next launch before maintenance.
3. With explicit operator approval, stop other Docker workloads and close applications that depend on them. Run `node scripts/rc55/interactive.mjs --restart-desktop` only during this window. This command can restart the entire engine once or twice. It can recover verified records from earlier sessions of the same engine and builder.
4. Require seven observations in three views over at least 120 seconds after the final restart. Repeat `node scripts/rc55/interactive.mjs --check` and confirm zero pending receipts. Confirm the protected build IDs, volume names, images and containers against the initial inventory. The comparison does not inspect volume contents. A first run can add the pinned Node base image.

On a failed check, stop and inspect the named stage. Preserve receipts and compare the full IDs on the issuing builder and its mirror. Never delete records using screenshot prefixes. Do not retry an uncertain tool call automatically.

## Hosted checks

After separate authorization to publish, require the CI verify and filesystem-isolation jobs and the configured CodeQL checks on the candidate. A local pass gives no hosted result. Require successful main checks and separate release approval before tagging.
