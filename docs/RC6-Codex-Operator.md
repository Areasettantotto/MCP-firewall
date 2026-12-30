# Codex CLI operator guide

Use [the session launcher](../README.md#rc62--codex-cli-and-time) for the mock and Time profiles. The launcher checks the proxy before starting Codex. It does not start Docker, manage the proxy or register anything globally. Keep direct Filesystem access on the [existing isolated pilot](../scripts/rc43/README.md).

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

## Troubleshooting

| Category | Check |
| --- | --- |
| `configuration` | Use exactly one supported profile and export the private key file path. |
| `cli` | Check the local `codex` executable, PATH and support for `codex mcp list --json`. Keep the output private. |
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
