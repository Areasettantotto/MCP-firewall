# Security policy

The current preview on `main` is the only supported line. Fixes target the latest revision. This project is intended for evaluation with synthetic data.

## Reporting a vulnerability

If **Security → Report a vulnerability** is available on GitHub, use that private channel. Otherwise, ask the maintainer for a private reporting channel in a generic issue without disclosing any vulnerability details. Wait for a private channel before sending a report.

Include the affected revision, a minimal reproduction with synthetic data, expected and actual behavior, and likely impact. Remove tokens, personal information and private infrastructure details. Coordinate disclosure with the maintainer. Never post sensitive details in public issues, discussions or pull requests.

## Trust boundaries

- The proxy checks routed tool calls. Direct access to a downstream system bypasses its policies. Discovery is forwarded. Only the bundled mock is supported.
- The unauthenticated demo trusts local processes. Keep it on loopback and avoid port forwarding. With `npm run dev`, the local mock can use Telegram without proxy keys. Any local process can then trigger bot notifications and approve requests. Use a trusted machine and synthetic data only. Production and Supabase always require both distinct keys.
- A client key grants access to the MCP session endpoints. The approval key permits proxy administration, including decisions. In Supabase mode, policy administration and dashboard reads require a separate authenticated operator with the `firewall_admin` app metadata flag under RLS.
- The dashboard and its scripts can access the approval key stored in the tab. Use trusted devices and origins. Clear session storage when finished. Use a private Telegram chat since anyone able to act in the configured chat is trusted.
- Keep secrets out of source control, browser environment variables, images and logs. Rotate exposed credentials at their issuer, replace local copies and restart affected services. Never distribute a Supabase service role key to clients.
- Restrict network access and terminate TLS before exposing authenticated HTTP. Set the exact browser origin. Use a single proxy instance and review broad wildcard rules.

## Limitations

Approval revalidation cannot make a database read and tool dispatch atomic. A change after the final read may be missed. Human consent is separate from execution success. Retries can repeat side effects. Rate limits and pending requests are process-local.

The audit is best effort. Arguments, errors and approval text can reveal sensitive data, including through Telegram previews. Restrict access, define retention and avoid real secrets in tools. See the [README](README.md) for configuration, default denial and approval semantics.
