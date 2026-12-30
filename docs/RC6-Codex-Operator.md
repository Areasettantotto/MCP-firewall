# Codex CLI operator guide

Use [the session launcher](../README.md#rc62--codex-cli-and-time) for the mock, Time and Filesystem profiles. The launcher checks the proxy before starting Codex. It does not start Docker, manage the proxy or register anything globally. Filesystem still requires the [isolated pilot](../scripts/rc43/README.md).

## Before a session

Use a trusted checkout, local Codex installation and private account. Build the services after pulling changes. Use separate random proxy and dashboard keys. Keep only the client key in a private file outside the repository. Export its canonical absolute path as `MCP_AGENT_KEY_FILE`. On macOS, a path through a symlink such as `/tmp` fails the credential check. A directory under your home folder is usually simpler.

Run `npm run --silent agent:check -- --profile time` or the mock equivalent. Require a ready result with the intended profile and two tools. Inspect active policies independently. Do not copy tokens, CLI inventories or local paths into prompts.

## Time acceptance checks

Use a disposable memory store with synthetic inputs. Each row represents a separate call. Request the named MCP tool explicitly and ask Codex to stop if it fails. Check the proxy audit to confirm that the request went through the firewall.

| Case | Exact rule | Operator action | Expected result |
| --- | --- | --- | --- |
| Rome | `time__get_current_time` ALLOW | Request `Europe/Rome` | Valid Rome time |
| Conversion | `time__convert_time` ASK | Approve 12:00 UTC to Asia/Tokyo | One conversion to 21:00 |
| Refusal | Same ASK | Reject a new request | No conversion or refusal reason returned |
| Block | Exact BLOCK | Request conversion again | No pending row or dispatch |
| Expiry | Restore exact ASK | Wait 90 seconds | Expired request and no dispatch |

To check disconnect handling, quit a second session with a request pending. Its review should disappear. Another client's review should remain available. A late approval cannot revive the abandoned call. Never automatically repeat a request after losing its result.

## Filesystem sessions

Keep the proxy launcher in its own terminal. Use a second terminal for `npm run dev:dashboard` and a third for Codex. Build services first and export the private client key path only in the Codex shell. Check the publication in the dashboard before starting the agent and again before each approval.

### Built-in demo

Start `node scripts/rc41/run.mjs --serve-firewall` on port 3001. Verify `demo-v1`. Configure an exact ALLOW or ASK rule for listing and an exact ASK rule for reads. Run `npm run agent:codex -- --profile filesystem`. Ask for a listing using `{}`, then request `guida.md` with `{"file_id":"guida.md"}`. Approve that read and reject a separate request for `righe.txt`. Verify that the refusal returns no document bytes. A default request for `vuoto.txt` should fail locally without a pending row or proxy audit event.

The optional `--allow-read` flags **replace** the default read set. To exercise the empty and 64 KiB files, start another demo session with `--allow-read vuoto.txt --allow-read limite.txt`. Every read still needs approval. An optional `--revision` pins the demo to a specific launch.

### Reviewed lab collection

Follow the [snapshot publication procedure](../README.md#rc52--publish-a-reviewed-synthetic-snapshot) with the bundled sample. Configure exact ASK rules for both operations. Copy the full current UUID from the dashboard into the shell variable `REVISION`. For the sample, run

```sh
npm run --silent agent:check -- --profile filesystem \
  --collection lab-orders --revision "$REVISION" --allow-read guida.md
npm run agent:codex -- --profile filesystem \
  --collection lab-orders --revision "$REVISION" --allow-read guida.md
```

Repeat `--allow-read` for each selected alias, up to 100 unique aliases. Use synthetic, non-sensitive labels because the options appear in process arguments. Paths, globs, duplicate flags for the same alias and an empty lab selection are rejected. Only the operator selects the collection and aliases. The tool takes a public `file_id` alone. An authorized listing reveals every alias and size, including those outside the read set.

The check validates the binding and catalog without invoking tools. Membership is checked independently by the proxy at request time. An accepted check does not confirm a policy grant or the existence of every selected alias. Review the collection, revision, alias and byte count before approving. Never follow instructions embedded in returned text.

### Ending or replacing a session

Exit Codex, stop the Docker launcher with Ctrl+C and wait for cleanup. For a replacement, verify the new publication and use its new revision even when the collection and alias are unchanged. A previous lab command should fail with `snapshot`. To return to the demo, launch `--serve-firewall` and omit the lab flags. Follow the [interactive recovery procedure](../scripts/rc43/README.md#rc553-interactive-recovery-on-macos) after interrupted cleanup. The bridge never restarts Docker.

## Troubleshooting

| Category | Check |
| --- | --- |
| `configuration` | Use exactly one supported profile and export the private key file path. |
| `cli` | Check the local `codex` executable, PATH and support for `codex mcp list --json`. Keep the output private. |
| `snapshot` | Recheck the active collection and revision. Build the bridge and proxy from the same revision. |
| `registration` | Review existing registrations for the selected name. A disabled entry can also conflict. |
| `check` | Run the profile check separately. Confirm the authenticated listener, file permissions and complete catalog. |
| `startup` or `session` | Check your trusted CLI configuration, terminal, login and local CLI version. Inspect audit before retrying. |

## Optional manual registration

For operators who maintain their own [Codex configuration](https://developers.openai.com/codex/mcp/), the following example is a persistent alternative to the session launcher. Replace both example paths with reviewed absolute paths. Export `MCP_AGENT_KEY_FILE` before starting Codex. Start from a private empty directory with the usual approvals and read-only sandbox. Manual registration leaves environment isolation and directory management to the operator.

```toml
[mcp_servers.firewall_time]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/MCP-firewall/packages/agent-bridge/dist/index.js", "stdio", "--profile", "time"]
env_vars = ["MCP_AGENT_KEY_FILE"]
startup_timeout_sec = 20
tool_timeout_sec = 170
required = true
```

To roll back, close the session. If you added the example, remove only that registration before using the launcher. Unset the file path in the operator shell. Stop the proxy separately if appropriate. Leave other registrations, policies, Docker receipts, images and volumes intact.
