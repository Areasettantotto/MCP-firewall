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

## Filesystem pilot

The [RC4.5 launcher](scripts/rc43/README.md) is for local synthetic data only. The server sees a read-only volume. Only the host launcher handles Docker. The Filesystem proxy runs separately as UID 10001 without mounts. Its dedicated bridge permits outbound networking. Use a trusted local Docker engine with no unauthenticated TCP daemon. The Filesystem server remains offline. The adapter exposes two operations, rejects wildcard grants and treats an exact read ALLOW as BLOCK. Pending reviews contain only public metadata. No file contents or internal names belong in logs, review rows or Telegram. Never publish personal files or credentials.

## Limitations

Approval revalidation cannot make a database read and tool dispatch atomic. A change after the final read may be missed. Human consent is separate from execution success. Retries can repeat side effects. Rate limits and pending requests are process-local.

The audit is best effort. New entries omit raw errors and free-form parameters. Telegram receives recognized mock tool names, demo order IDs, approval identifiers, outcomes and aggregate statistics. Pending requests still contain full arguments in the dashboard and, if enabled, Supabase. Successful finalization clears the arguments and reason from the pending row. Old records, backups and previously sent messages are outside this cleanup. The caller may receive a refusal reason. Restrict access, define retention and avoid real secrets in tools. See the [README](README.md) for configuration, default denial and approval semantics.
