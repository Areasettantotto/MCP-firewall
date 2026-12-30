# MCP Firewall

**Public preview · Synthetic data only**

MCP Firewall checks calls to the bundled order demo, MCP Time or an isolated synthetic Filesystem collection. A client can read an order immediately, while a cancellation waits for a human decision. The Italian dashboard shows pending calls, rules and recent outcomes.

[![An order lookup succeeds. An operator rejects a cancellation and the audit log records both outcomes.](docs/media/mcp-firewall.gif)](docs/media/mcp-firewall.mp4)

[Watch the illustrated demo in MP4](docs/media/mcp-firewall.mp4) · 12 seconds, silent

This preview lets you test tool permissions, rate limits and approval races with synthetic orders. Only calls routed through this proxy are checked. The proxy selects one downstream at startup. Connecting arbitrary external servers is outside this preview.

## Quick start

Use Node.js 22.11 or later with npm and a fresh checkout. Run commands from the repository root. No accounts or credentials are needed for the loopback demo.

```sh
npm ci
npm run dev
```

Open [the dashboard](http://localhost:3000). In another terminal run

```sh
curl -fsS http://127.0.0.1:3001/health
npm run demo
```

The client lists the tools, reads `ORD-101` and requests cancellation. In **Approvazioni**, inspect the arguments and select **Approva** or **Rifiuta** within 90 seconds. Open [Audit log](http://localhost:3000/audit) and expand a row to see the outcome. Rejection, blocking or expiry makes the demo client exit with code 1.

| Tool | Arguments | Initial rule |
| --- | --- | --- |
| `verifica_stato_ordine` | `ordineId` such as `ORD-101` or `ORD-102` | ALLOW |
| `cancella_ordine` | `ordineId` and optional `motivo` | ASK |

Both tools use in-memory orders. Restarting the proxy resets the mock, local policies, pending calls, rate counters and local audit history. To test BLOCK, edit the exact cancellation rule in [Policy](http://localhost:3000/policies) and repeat the demo.

## Architecture

```mermaid
flowchart LR
  Client[MCP client] <-->|HTTP SSE and POST| Proxy[Express MCP proxy]
  Proxy -->|tools/call| Gate{Policy and rate limit}
  Gate -->|BLOCK| Deny[Stop]
  Gate -->|ALLOW| Dispatch[Dispatch]
  Gate -->|ASK| Queue[Pending approval]
  UI[Next.js dashboard] <-->|Admin HTTP| Proxy
  Proxy <--> Queue
  Bot[Optional Telegram bot] <-->|Long polling and messages| Queue
  Queue -->|Approved| Check{Fresh policy check}
  Queue -->|Rejected or expired| Deny
  Check -->|Unchanged ASK| Dispatch
  Check -->|Changed or unavailable| Deny
  Dispatch <-->|MCP stdio| Mock[Mock order server]
  Dispatch --> Audit[Audit]
  Deny --> Audit
  Proxy <-->|Optional persistence| DB[(Supabase)]
  Audit -->|Optional| DB
  UI <-->|Auth, RLS and Realtime| DB
```

The npm workspaces use TypeScript, the MCP SDK, Express, Zod, Next.js and React. The mock adapter starts a child process over stdio. Before listening, it checks that the catalog contains exactly the two order tools. Discovery returns a copy of that catalog and dispatch rejects unlisted names. The policy engine handles tool calls. The proxy accepts HTTP with SSE and a separate message endpoint. A local [stdio bridge](#rc61--stdio-bridge-for-mock) supports authenticated mock, [Time](#rc62--codex-cli-and-time) and [Filesystem](#rc63--codex-cli-and-filesystem) sessions with Codex CLI. Streamable HTTP remains unsupported.

### Downstream adapters

Leave `MCP_DOWNSTREAM` unset or set it to `mock`. Set it to `time` for MCP Time. The [RC4.5 Filesystem pilot](scripts/rc43/README.md) requires its own launcher and a local Docker engine. The registry selects one adapter for the lifetime of the proxy. The executable and arguments are fixed in code. The policy, rate limit, approval, revalidation and audit steps remain in the proxy.

`GET /health` returns HTTP 200 with `{"ok":true}` while the adapter is ready. If its stdio connection closes, the proxy returns HTTP 503 with `{"ok":false}` and stops serving the catalog and dispatching tools. This reports connection state, not the result of an active probe. Restart the proxy to restore the mock. As with any restart, in-memory orders reset.


### External MCP Time on macOS and Linux

Use Python 3.12 or 3.13 with venv support. Install the [pinned Time server](https://pypi.org/project/mcp-server-time/2026.11.18/) once from the repository root. The default mock and the existing Docker image require no Python. The default image starts the mock.

```sh
npm ci
npm run build:services
python3 -m venv .venv-time
.venv-time/bin/python -m pip install -r requirements-time.txt
node --test tests/time-live.mjs
```

Set `MCP_DOWNSTREAM=time` in the root `.env` and supply distinct private `MCP_API_KEY` and `MCP_APPROVAL_KEY` values. Run `npm run dev`. Use the approval key in the dashboard and the client key for MCP. The order demo script is specific to mock mode.

Time calls start blocked. Create enabled, exact rules in **Policy** or the configured Supabase policy store. Suggested test settings use 30 calls per minute per tool.

| Public tool | Suggested rule | Required arguments |
| --- | --- | --- |
| `time__get_current_time` | ALLOW | `{"timezone":"Europe/Rome"}` |
| `time__convert_time` | ASK | `{"source_timezone":"UTC","target_timezone":"Asia/Tokyo","time":"12:00"}` |

Use explicit IANA names with the correct case. Time approvals require dashboard review. Wildcards cannot grant Time access. The proxy rejects extra fields, raw server tool names and all other tools. Only validated date, time zone, weekday and daylight-saving fields are returned for each instant. The server defaults to UTC. The adapter runs one pinned process with a cleared environment, no runtime downloads and no automatic retry. A catalog change or disconnect requires a restart. To return to the order demo, select `mock` and restart.

### Synthetic Filesystem pilot

Run `bash scripts/validate-rc45.sh` after installing the Time server and starting Docker Desktop. See the [operator guide](scripts/rc43/README.md) for the interactive launcher. The default Filesystem demo uses the four built-in documents. Reads always require an exact ASK rule and human approval. The default Docker command still starts the mock. The Filesystem launcher overrides the entry point.

### RC5.1 — Check a synthetic collection offline

After `npm ci`, run this from the checkout root. The shell reads the [sample](scripts/rc51/synthetic.json) and supplies its bytes on standard input.

```sh
node scripts/rc51/collection.mjs --check < scripts/rc51/synthetic.json
```

The sample returns one JSON line with the public collection ID, document count, total UTF-8 content bytes and a deterministic SHA-256 fingerprint.

```json
{"collection":"lab-orders","count":2,"bytes":29,"fingerprint":"0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6"}
```

Use a reviewed synthetic input outside the checkout for your own tests. The validator accepts one strict JSON object with schema 1 and 1–100 unique text documents. Limits are 8 MiB of input, 64 KiB per document and 4 MiB of decoded content in total. See the [collection contract](docs/RC5-Collections.md#rc51--offline-publication-contract) for names, encoding and fingerprint rules.

The command exits with 0 for valid input, 1 for invalid input or a read failure, and 2 for incorrect usage. It does not publish documents, change policies or start Docker.

### RC5.2 — Publish a reviewed synthetic snapshot

Use the [interactive operator setup](scripts/rc43/README.md#interactive-pilot) with separate client and approval keys. Review the input and compare its offline fingerprint before starting the launcher. For the sample, run

```sh
node scripts/rc41/run.mjs --serve-collection \
  --expect 0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6 \
  < scripts/rc51/synthetic.json
```

A mismatch stops before Docker starts. Only the reviewed snapshot is published, with a new revision for every launch. The operator must explicitly grant ASK for both `filesystem__list_directory` and `filesystem__read_text_file`. ALLOW blocks both tools on custom collections. Stop with Ctrl+C before changing collections. Restart with `--serve-firewall` to return to the built-in demo.

For a full test use `bash scripts/validate-rc52.sh` from the `MCP-firewall` checkout with the RC5.1 prerequisites. This also checks the built-in demo and uses temporary keys for the custom test. The test only auto-approves the bundled synthetic example. Each flow cleans its own images and completed Buildx records. Build cache is preserved. Use `--collection-only` for the isolated sample check alone.

### RC5.3 — Review a collection in the dashboard

Start the proxy and dashboard together using the same release. Enter the approval key under **Connessione**. The dashboard shows the active read-only collection, document count and revision even when the queue is empty. Check the revision before approving. For reads, verify the public alias and byte count too. The dashboard never previews document text. A stale or incomplete request cannot be approved. Reject it or wait for expiry and request a fresh review.

The policy editor marks ALLOW as blocked for both custom tools. The built-in demo still permits an exact ALLOW for listing. Mock and Time retain their existing policy behavior.

Run `bash scripts/validate-rc53.sh` for the full check. It includes the previous validation stages and reuses their Docker runs and cleanup.

### RC5.4 — Replace a collection safely

Stop the launcher with Ctrl+C and wait for cleanup before starting another publication. Review the replacement and use its own expected fingerprint. Every start creates a fresh revision. A disconnected Filesystem session loses its pending requests. Approvals from an earlier launch cannot authorize a read on the replacement.

Run `bash scripts/validate-rc54.sh` with Docker Desktop running. This includes offline validation, dependency checks, the regression suite, live Time and the production build. It starts the two pinned synthetic snapshots in sequence, then returns to the built-in demo. The test stops the proxies with SIGTERM and SIGINT during pending reads and checks two simultaneous sessions. It uses temporary credentials and does not change your interactive configuration.

The launcher checks the local Buildx history before building, after each export and after cleanup. Keep the checkout name `MCP-firewall` and use the local `desktop-linux` or `default` context. Other projects, including `docker/8.2`, and the build cache are preserved. If an unknown project record blocks validation, inspect its full ID with `docker buildx history ls --no-trunc` before taking any action.

On macOS, interactive sessions save private host receipts and reconcile returning BuildKit IDs at the next launch. See [interactive recovery](scripts/rc43/README.md#rc553-interactive-recovery-on-macos) for the optional Docker Desktop restart check and the recovery command.

### RC5.5 — Release check on macOS

Reserve a maintenance window. Restarting Docker Desktop affects every local project. Start Desktop first, finish other builds and stop applications using Docker. Use the standard local contexts without Docker or Buildx overrides. Running containers, unsafe restart policies and unfinished builds in the monitored views stop the check.

For RC5.5.1, enable automatic recovery of the current run's history records with the following command.

```sh
bash scripts/validate-rc55.sh --restart-desktop --recover-builds --expect-only docker/8.2
```

Use `--expect-only docker/8.2` when that is the only expected build. Otherwise omit the last two arguments to preserve the entire initial history. The check compares the engine, history, image IDs, container IDs and volume names across the full RC5.4 run. A first run may pull the pinned Node base. Volume contents and build cache size are outside this comparison.

The recovery mode restarts **Docker Desktop once or twice**. If the first restart reveals previously removed records, only verified completed records from this run can be removed in one batch. The check then restarts Desktop a second time without rebuilding. Success requires seven clean observations across the active view and both local builder views over at least 120 seconds after the final restart. Unexpected changes or a second recurrence stop validation. Keep the error summary and inspect the history before retrying. Never prune shared resources.

The original `bash scripts/validate-rc55.sh --restart-desktop` still performs one restart and three read-only checks afterward. It stops on reappearing records.

For the same functional checks without restarting Docker, run `bash scripts/validate-rc54.sh`. Record the separate restart check as pending. See the [RC5 release notes and rollback procedure](docs/RC5-Release.md).

## MCP clients

- Open `GET http://127.0.0.1:3001/sse` and post to the session URL advertised by the stream under `/messages`.
- In authenticated mode, send `Authorization: Bearer <client-key>` on **both** requests. Set a call timeout of at least 110 seconds. See the [SDK client example](tests/client.mjs).
- Use a single proxy instance. Keep SSE buffering off and allow long connections at any reverse proxy. Use HTTPS beyond a trusted local machine.

### RC6.1 — Stdio bridge for mock

This first stage of the [Codex integration plan](docs/RC6-Codex.md) supports a standard MCP stdio client and the two synthetic order tools. It runs locally on macOS and Linux. Existing direct SSE clients can still use all three adapters.

1. Run `npm ci` and `npm run build:services`. Configure the proxy with `MCP_DOWNSTREAM=mock`, port 3001 and two distinct random keys in the root `.env`. Start `npm run dev` in a separate terminal. Use only the approval key in the dashboard.
2. In a separate shell, create a private directory outside the checkout, for example `mkdir -m 700 "$HOME/.mcp-firewall-agent"`. Using a secure editor, save **only** the client key matching `MCP_API_KEY` in `$HOME/.mcp-firewall-agent/client.key`. Use a single line of bearer-token characters, such as a random hex string. Set the file mode to 600. Use a canonical absolute path with no symlinks. Keep this dedicated file separate from the proxy environment.
3. From the repository root, run the check with the file path in the environment.

```sh
export MCP_AGENT_KEY_FILE="$HOME/.mcp-firewall-agent/client.key"
npm run --silent agent:check -- --profile mock
```

A successful check exits with 0 and prints `{"ready":true,"profile":"mock","tools":2}`. It connects, verifies authentication and compares the complete catalog. It never calls a tool or changes a policy. Readiness grants no permissions. Exit 1 reports a failure category. Check the profile and file permissions for `configuration`, the proxy version and distinct credentials for `authentication`, the local listener for `transport` and the selected downstream for `catalog`.

For an MCP host, use absolute paths to Node and the compiled entry point. The equivalent command from the checkout root is

```sh
env -i MCP_AGENT_KEY_FILE="$MCP_AGENT_KEY_FILE" "$(command -v node)" \
  "$PWD/packages/agent-bridge/dist/index.js" stdio --profile mock
```

The host sends MCP frames on stdin and reads stdout. Allow 20 seconds for startup and 170 seconds per tool. The bridge allows 160 seconds for the mock path, including the 90-second human review and the SDK's 60-second downstream timeout. It accepts up to four concurrent requests and 64 KiB per incoming stdio frame. Use `ORD-101` or `ORD-102`. Cancellation accepts an optional `motivo` of up to 500 UTF-16 code units. Unknown tools, extra arguments and other IDs fail locally before proxy audit. The bridge omits cancellation notes and operator refusal reasons from its replies.

To verify a refusal, read `ORD-101`, request cancellation, select **Rifiuta** in **Approvazioni** and read the order again. Its status should be unchanged. Close the client to end its session. The operator controls proxy shutdown. No global registration, Docker access, model calls or policy changes are required.

### RC6.2 — Codex CLI and Time

Use a trusted local `codex` executable on your PATH. Verify it with `codex --version` and `codex mcp list --help`. The launcher requires JSON inventory, session configuration overrides, read-only sandbox support and `--no-daemon`. See [Codex MCP settings](https://developers.openai.com/codex/mcp/) and the [CLI reference](https://developers.openai.com/codex/cli/reference/). The launcher never installs or updates tools.

1. Complete the [Time setup](#external-mcp-time-on-macos-and-linux), including the exact rules for a synthetic trial. Start the proxy and dashboard. Confirm that your own proxy is listening on port 3001.
2. Follow the [private client key setup](#rc61--stdio-bridge-for-mock) with the key for this proxy. In a separate shell, run the commands below from the repository root.
3. Check that Codex shows `firewall_time` with exactly two tools. Ask for the current time in Rome via `time__get_current_time`. Then request 12:00 UTC in Asia/Tokyo via `time__convert_time`. Review the arguments in **Approvazioni**. Approval should return 21:00 in Tokyo. Repeat with a rejection. Check **Audit log** after each decision.

```sh
npm run build:services
export MCP_AGENT_KEY_FILE="$HOME/.mcp-firewall-agent/client.key"
npm run --silent agent:check -- --profile time
npm run agent:codex -- --profile time
```

For orders, restart the proxy with `MCP_DOWNSTREAM=mock` and use `--profile mock` on both commands. The session name is then `firewall_mock`. The launcher checks for a conflicting registration and runs discovery again before starting Codex in a private, empty directory. It supplies settings for this invocation only. The tool budgets are fixed at 160 seconds for the bridge and 170 seconds for Codex to cover the longest supported downstream timeout. The proxy still expires a pending review after 90 seconds.

The launcher starts an interactive session without an initial prompt. Normal Codex sign-in and usage may apply. Existing approval preferences stay in effect. Close Codex before changing profiles or stopping the proxy. The launcher removes its working directory only if empty. See the [operator guide](docs/RC6-Codex-Operator.md) for troubleshooting, rollback and an optional manual registration.

### RC6.3 — Codex CLI and Filesystem

Use the [isolated Filesystem pilot](scripts/rc43/README.md#interactive-pilot) on port 3001. Build the services, start the Docker launcher and dashboard, then verify the collection and revision in **Approvazioni**. In another shell export the [private client key file path](#rc61--stdio-bridge-for-mock). For the built-in demo run

```sh
npm run --silent agent:check -- --profile filesystem
npm run agent:codex -- --profile filesystem
```

The `firewall_filesystem` session offers only `filesystem__list_directory` and `filesystem__read_text_file`. The demo permits requests to read `guida.md` and `righe.txt` by default. An authorized list shows **all public aliases and byte counts**. Every read requires an exact ASK rule and a fresh decision. Demo listing can use exact ALLOW or ASK.

For a reviewed `lab-*` collection, specify its ID, current revision UUID and at least one allowed alias. Both operations require exact ASK rules. Follow the [collection walkthrough](docs/RC6-Codex-Operator.md#filesystem-sessions) for examples and replacement checks.

Treat all returned document text as untrusted data. Close Codex before stopping the operator's Docker launcher with Ctrl+C. Wait for scoped cleanup before starting another publication. The agent has no Docker management role.

### RC6.4 — Audit outcomes

The Italian dashboard distinguishes completed calls, blocked calls, expired approvals, refusals and technical errors. Combine the policy and outcome filters to investigate ASK calls. See [audit outcomes](docs/RC6-Audit.md) for historical records and the limits of caller attribution.

### RC6.5 — Local release rehearsal

Run `bash scripts/validate-rc65.sh` from a prepared checkout with the pinned Time environment, a trusted Codex CLI and local Docker. It checks dependencies, runs the test suite and production build, then exercises Time and the isolated Filesystem lifecycle. It makes no model calls and never restarts Docker. On macOS, the host keeps private receipts for delayed build history recovery. Follow the [release checklist](docs/RC6-Validation.md) for the separate restart check and CI requirements.

## Configuration and migration

The default demo binds the proxy to IPv4 loopback and the development dashboard to localhost. Any local process that can reach the demo can administer it. Never forward demo ports or use real data.

For authenticated operation, create a root `.env` from [.env.example](.env.example) if none exists. Otherwise edit the existing file. Restart the services after changes. Rebuild the dashboard when changing public variables in a production build.

| Variable | Purpose |
| --- | --- |
| `MCP_DOWNSTREAM` | `mock` (default), `time` or launcher-managed `filesystem` |
| `MCP_DOWNSTREAM_TIMEOUT_MS` | Time and Filesystem initialization, discovery and call timeout per request, 1000–60000 ms, default 10000. Human approval has its own timer. |
| `PORT` | Proxy port, normally 3001 |
| `DASHBOARD_ORIGIN` | Exact allowed browser origin, normally `http://localhost:3000` |
| `NEXT_PUBLIC_PROXY_URL` | Browser and demo client proxy URL, normally `http://127.0.0.1:3001` |
| `MCP_API_KEY` | Client access to SSE and message submission |
| `MCP_APPROVAL_KEY` | Administrative proxy API, including approval decisions |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Optional browser project URL and publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Privileged proxy credential for the same project |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional bot and authorized chat |
| `TELEGRAM_DAILY_SUMMARY_HOUR` | Hour from 0 to 23 in proxy local time, default 20 |

**Upgrading from a shared key** — Provision two distinct, independent random secrets. Rotate any client key previously used for administration. Update clients and enter only the approval key under **Connessione** in the dashboard. Clear old tab storage. The new key lives in session storage scoped by proxy URL. Save an empty field to remove it. Never put secrets in `NEXT_PUBLIC_*`.

The proxy rejects a single key or equal keys. Production (`NODE_ENV=production`) binds to all IPv4 interfaces and requires both keys. Enabling Telegram or Supabase requires both keys even in development. For the keyless loopback demo, leave both integrations unconfigured. Health is public. Browser origin checks supplement bearer authentication.

**Upgrading policies** — Review enabled rules before switching. Add an exact rule for each intended tool that previously relied on implicit access. Inspect broad wildcards. Local startup and the initial SQL migration already seed both demo rules. Existing databases do not need a schema change or a repeat migration.

## Policy and approval semantics

1. Only enabled rules match. Names are case-sensitive. Only `*` is special and matches zero or more characters. Exact names win, then the wildcard with the most literal characters. At equal specificity, the newest rule wins after accounting for UTC offsets and PostgreSQL microseconds. If creation instants also tie, BLOCK wins over ASK, then ALLOW. For identical actions, the lexicographically smallest rule ID wins. No match means **BLOCK**, including disabled or deleted demo rules without a matching fallback.
2. Each resolved call consumes at most one slot in a sliding 60-second window per tool, shared across sessions. The demo rules allow 30 attempts per minute. A denied or rejected attempt can consume a slot.
3. ALLOW dispatches immediately. BLOCK stops the call. ASK creates a pending request for up to 90 seconds. Dashboard and Telegram compete for the same request. The first decision claims it. With Supabase, saving the transition from pending must succeed. Rejection, cancellation while waiting and timeout prevent dispatch.
4. Approval records consent only. Immediately before dispatch, the proxy reads the current rules again, bypassing both the cache and any in-flight lookup. Only the same enabled ASK rule with unchanged ID, creation timestamp, pattern and rate limit can proceed. A different winner, even ALLOW, requires a new invocation. Unrelated edits do not invalidate consent. The proxy forwards the original call and checks cancellation without spending a second rate slot.
5. Supabase initial lookups may share an active read. Only denials can be reused from the three-second cache. Failed, malformed or truncated policy reads prevent execution. A new approval check supersedes pending initial reads. Older reads cannot refill the cache, and a final response overtaken by a newer response fails closed.

The final read and downstream dispatch are separate operations. Changes after the read, or edits reverted between reads, may go undetected. Cancellation cannot undo an operation already dispatched. Duplicate decisions cannot replay an invocation. Separate client retries count as new calls.

## Dashboard and audit

Without Supabase the dashboard reads the proxy's administrative API every 1.5 seconds and shows the latest 100 events. **Policy** manages rules and **Approvazioni** handles decisions. The **Audit log** records the policy decision, latency including human wait time, `is_error` and a standardized error description. An approved call can still fail. A failed final policy check is logged as BLOCK. Rejection is ASK with MCP error `-32004`. Expiry is TIMEOUT.

New audit events retain public Time and Filesystem names without arguments, recognized mock tool names and demo order IDs (`ORD-101` or `ORD-102`) from the call. Other tool names are grouped under `altro`. Free text, extra arguments and raw error details are omitted. Pending Filesystem reviews show only public metadata and omit the operator’s refusal reason from client responses. Other adapters can show full pending arguments and return a refusal reason. The downstream mock receives the original arguments on dispatch. Use synthetic data only.

Local history is volatile. Supabase audit inserts run asynchronously and may be lost on shutdown or write failure. Sessions, timers and approval callbacks remain process-local even with persistence. In Supabase, a successful decision or expiry clears the pending row's arguments and reason in the same update. Abandoned pending rows are expired without replay, including after a restart. Failed updates can leave data pending until cleanup succeeds. Existing audit records and finalized approval rows are unchanged.

## Optional Supabase

1. Use a dedicated project with the public schema available through the Data API. Run [0001_init.sql](supabase/migrations/0001_init.sql) once on a new project with Supabase roles, `auth.jwt()` and the Realtime publication.
2. Create an email/password operator in Auth. From a trusted SQL editor, replace the placeholder with that user's UUID and verify the returned row.

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"firewall_admin":true}'::jsonb
where id = '<OPERATOR_UUID>'::uuid
returning id;
```

3. Set both proxy keys and the three Supabase variables above. Keep the service role key server-side. If using the proxy URL override `SUPABASE_URL`, point it at the same project. The legacy browser key alias is `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Restart and sign in again after role changes. The dashboard reads tables and writes policies directly under row-level security (RLS). It refreshes on Realtime events and every ten seconds. Decisions still go to the proxy with the approval key. Possession of that key authorizes decisions independently of the dashboard login.

## Optional Telegram

Create a dedicated bot with [BotFather](https://t.me/BotFather), send it a private message and obtain the numeric chat ID using [getUpdates](https://core.telegram.org/bots/api#getupdates) from a trusted environment. Keep the token out of logs and shell history. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Use one polling process per bot with no active webhook.

**Upgrading a Telegram demo** — Set independent `MCP_API_KEY` and `MCP_APPROVAL_KEY` secrets and enter only the approval key in **Connessione**. The former `--local-telegram-demo` flag no longer permits keyless access. Setting only one Telegram field or using a group ID prevents startup. To disable Telegram, clear both bot token and chat ID.

Restart the proxy and run the demo. Use a private chat with a positive ID. Commands and decisions require the configured non-bot sender in that private chat. A decision must match the specific bot message for the pending request. Only recognized mock tools and order IDs get approval buttons. Other requests require dashboard review. The bot omits extra arguments, including `motivo`. Inspect the dashboard before deciding if details are omitted. A Telegram outage leaves the dashboard available.

Use `/stats` or `/riepilogo` for the last 24 hours. The daily summary includes decision counts, top tools and mean latency. ASK approvals include downstream errors. Local counts cover only the current process lifetime. With Supabase, if the service role has only the explicit audit insert grant, an administrator must grant the summary reader access to the columns it uses.

```sql
grant select (id, created_at, tool_name, decision, latency_ms, error_message)
on public.audit_logs to service_role;
```

## Docker

The image runs the production proxy and mock only. Prepare a private env file with both keys and stop any other proxy using port 3001. With the default ports, run

```sh
docker build -t mcp-firewall:local .
docker run --rm --env-file .env -p 127.0.0.1:3001:3001 mcp-firewall:local
```

Run `npm run dev:dashboard` separately after `npm ci`. The image does not provision Supabase or Telegram.

## Development and checks

`npm run dev` builds the mock, watches the proxy and starts the dashboard. Restart after editing the mock. `npm run dev:proxy` and `npm run dev:dashboard` start each side separately.

```sh
npm test
npm run build
```

Tests compile the services and use Node's test runner, loopback HTTP, mocked integrations and temporary PostgreSQL via PGlite. The full build also compiles and type-checks the Next.js dashboard. No live accounts are needed.

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Follow [SECURITY.md](SECURITY.md) for private disclosure and deployment precautions. This preview has no production security certification.

### RC5.1 validation

Run `bash scripts/validate-rc51.sh` for the offline example and focused tests. Add `--full` for the complete RC4.5 regression checks including npm audits, live Time, production build and Docker Desktop isolation with scoped history cleanup. This requires the pinned Time server, network access, Docker Desktop with Buildx history support and the checkout name `MCP-firewall`. The full run ends with `RC5.1 VALIDATA`.

### RC3.3 release check

On macOS or Linux, use a checkout with the Node dependencies installed and Python 3.12 or 3.13 available. Stop any development build using this directory. From the project root run

```sh
bash scripts/validate-rc33.sh
```

This runs the full regression suite (including the five loopback tests), installs the pinned Time server into the project virtual environment, checks Python dependencies, runs two live tests and builds the application. The live checks exercise the adapter directly and through the firewall invocation path with temporary in-memory rules. They verify the Rome clock, UTC to Tokyo conversion, default denial, explicit grants, approval and audit minimization. No production service credentials are required.

A successful run ends with `RC3.3 PASS`. Check that none were skipped. The script prints the location of a private temporary directory with per-stage logs. Share only the summary when reporting a failure. A passing build alone does not validate network or Time behavior.

## License

Project code is available under the [MIT License](LICENSE). Third-party components retain their own licenses.
