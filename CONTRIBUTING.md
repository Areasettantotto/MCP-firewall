# Contributing

Use Node.js 22.11 or later and npm. From the repository root, install the locked workspaces with `npm ci`, then run `npm run dev`. Open the [dashboard](http://localhost:3000) and run `npm run demo` in another terminal. Use a fresh checkout without credentials for the loopback demo.

## Before opening a pull request

- Keep changes focused. Use strict TypeScript, ESM imports, two-space indentation and the existing workspace boundaries. Keep the UI in Italian and public documentation in English.
- Add deterministic regression tests for changed behavior. Use synthetic fixtures, local doubles and temporary databases. Do not rely on personal environment files or live services.
- For authorization changes, cover both allowed and denied calls. Check downstream effects, races, cancellation and audit outcomes. Keep privileged credentials server-side and preserve Supabase RLS.
- Run `npm test`, `npm run build` and `git diff --check`. The service and dashboard builds include type checking. There is no separate lint script.
- Update the README and environment example for changes to configuration, behavior or migration steps. Include the lockfile when dependencies change. Keep generated output and secrets out of commits.

Target `main`. Describe the problem, the change, validation results and any compatibility or security impact. Include screenshots for visible changes using synthetic data. Use the [security policy](SECURITY.md) for sensitive reports.

Contributions are submitted under the project's [MIT License](LICENSE). Respect third-party licenses and identify any new dependencies or assets.
