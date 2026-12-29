# RC4.5 — synthetic Filesystem integration

This pilot runs one authenticated loopback proxy connected to the RC4.1 Docker server. Use the existing Node workspace with dependencies installed, Docker Desktop on macOS or a local Linux Docker engine and a trusted operator account. The existing mock and Time startup commands still work without Docker.

## Validate

Run `bash scripts/validate-rc45.sh` from the checkout root with the pinned Time server already installed. This checks the Node pin and Filesystem lock, runs npm audit for both dependency trees, then runs the regression suite, live Time tests, production build and an authenticated SSE test against the container. Temporary keys and in-memory policies are used in test mode. The test does not load the proxy's root .env or use real Telegram or Supabase services. Detailed logs are local. Share only the summary.

The Docker stage can be repeated after a service build with `node scripts/rc41/run.mjs --verify-firewall`. It checks denied unauthenticated access, the two public tools, exact grants, disallowed ALLOW for reads, invalid inputs, denial, approval, duplicate decisions, policy revocation while pending, all four file contents and audit minimization. A PASS requires cleanup. The plain RC4.1 command still tests the server in isolation.

## Interactive pilot

1. Configure separate client and approval secrets in the existing root .env. Keep the default downstream selection unchanged. Review any enabled integrations first. In interactive mode the normal proxy configuration including Supabase and Telegram applies.
2. Run `npm run build:services && node scripts/rc41/run.mjs --serve-firewall` from the repository root. Start the dashboard separately with `npm run dev:dashboard`. Do not run a second proxy on the same port.
3. Use the existing dashboard or the configured Supabase policy store. No new grants are seeded. Add an exact enabled rule for `filesystem__list_directory` with ALLOW (suggested 10/min) or ASK. For `filesystem__read_text_file` use ASK (suggested 5/min). The editor disables ALLOW for reads. The firewall treats an existing read ALLOW as BLOCK. Wildcards never grant filesystem access.
4. Connect an authenticated SSE client. List with `{}` and request one read with `{"file_id":"guida.md"}`. Review the alias, byte count and revision in the dashboard. The operator must approve within 90 seconds. Avoid sensitive labels. Only the requesting client receives the verified bytes. Treat all document text as untrusted.
5. Stop with Ctrl+C. Each new run creates a new revision. If cleanup is interrupted, review only resources bearing the printed run label. Relaunch the previous mode normally to return to mock or Time.

## Boundaries

The demo uses the four built-in synthetic documents and joins the server's stdio to a dedicated child pipe. The proxy uses its own compiled copy of the exact synthetic manifest and validates all names, sizes and digests. The launcher supplies the fixed collection demo-v1 and a fresh revision UUID. The proxy accepts neither Docker commands nor filesystem locations. Direct startup without this launcher is unsupported. No general file import exists.

With [RC5.2 publication](../../README.md#rc52--publish-a-reviewed-synthetic-snapshot), replace the start command in step 2 and require exact ASK for both operations in step 3. The host checks a reviewed JSON stream once, publishes the text under generated names and probes every file from a read-only container. A second private frame transmits metadata to the proxy before the launcher connects MCP traffic. Single-snapshot validation accepts only the original sample fingerprint. The RC5.4 lifecycle command separately pins both fixtures. Custom reports in `.rc52/` omit the document manifest.

No Docker socket or credentials are passed through the pipe or mounted in the server. The proxy runs as UID 10001 in a separate container with no mounts, a read-only root, no capabilities, no privilege escalation and a dedicated bridge. Only the proxy publishes HTTP on 127.0.0.1. The Filesystem server stays offline with a read-only volume. The launcher passes approved settings over stdin before forwarding MCP frames. It never mounts the checkout, credentials or Docker socket. Use Docker Engine 28+ and BuildKit with a trusted local daemon. Disable unauthenticated Docker API access over TCP. Outbound traffic from the proxy is possible for configured integrations. Host services on localhost are not reachable at the same address inside the container.

The pilot reuses the pinned Node base and npm locks. Both builds use a fixed source epoch. These settings alone do not guarantee bit-identical images. Only synthetic files are supported. Run the GitHub Actions filesystem-isolation job before release.

## Local cleanup

RC4.5 labels each temporary build with a unique run ID and its role. The launcher removes its containers and synthetic volume, then removes only the matching untagged images by full ID without force or parent pruning. It checks for stopped and running containers and verifies that all pre-existing volume names remain. The local report in `.rc45/<revision>/result.json` records removed roles and the volume count. The previous RC4.2, RC4.3 and RC4.4 validation commands forward to RC4.5.

Cleanup also runs after errors and on SIGINT or SIGTERM. A protected image or incomplete cleanup prevents PASS. A daemon outage or forced termination can leave resources behind. Inspect the printed run label before any manual recovery. The base image, other projects and BuildKit cache are preserved.

Run `bash scripts/validate-rc54.sh` for the full check or `node scripts/rc41/run.mjs --verify-lifecycle` for only the three isolated launches. The latter uses synthetic fixtures and temporary keys. It stops A with SIGTERM and B with SIGINT before restoring the demo in a third isolated validation run. All three are torn down before PASS.

Keep the checkout name `MCP-firewall`. Use a local Docker Desktop or default Linux builder with Buildx history support. On macOS, the launcher also checks the other local context when both resolve to the same daemon. Each completed export is removed from history using its own BuildKit reference. Repeated reads at shutdown check for delayed entries, including records from earlier phases of the same validation. Existing records such as `docker/8.2` must remain present. Unrecognized project records stop validation for review. Failed builds without trustworthy metadata may leave a record. No cache pruning is performed.

### Older reports

Run `node scripts/rc43/cleanup.mjs` to preview. Add `--apply` to delete eligible older filesystem images only. The tool uses completed local reports, checks the exact server entry point and user, retains the latest available successful snapshot image and skips tags, repository digests and images referenced by stopped or running containers. It does not prune caches, networks, volumes or proxy images.

A process-wide budget of 120 incoming filesystem calls per minute is applied before validation, in addition to the selected per-tool policy. At most five pending reviews and two concurrent dispatches are allowed. A single-use request binds the selected document and revision before approval. A catalog change, transport failure, bad response or timeout invalidates the connection. An interrupted or invalidated call cannot silently retry or fall back. The two public tools are the only forwarded operations. Pending rows contain a public projection, audit arguments stay empty, and Telegram offers no filesystem approval buttons.

### RC5.5.3 interactive recovery on macOS

Both interactive modes save a private receipt per exported build in
`~/.mcp-firewall-builds/` before clearing history. Each receipt contains the
local engine ID, builder, full BuildKit ID and context name. Keep the directory
private. The launcher checks for reappearing IDs on the next interactive start.
It does not run a background service or restart Docker on its own.

After stopping the launcher with Ctrl+C, use the same local Docker Desktop
context, with no Docker or Buildx overrides. Inspect the active history with
`node scripts/rc55/interactive.mjs --check`. Use `--recover` to reconcile
known IDs without starting a new build. For a persistence test use
`node scripts/rc55/interactive.mjs --restart-desktop` during a maintenance
window. This restarts Docker Desktop for all projects once, or twice if
records return. Stop other Docker workloads before recovery. The check compares
three history views, image and container IDs and volume names. It retires
the receipts only after a clean observation period of at least 120 seconds.
Unknown project IDs, conflicting names, active builds or inventory changes
stop recovery. Never import receipts from another user or checkout.
