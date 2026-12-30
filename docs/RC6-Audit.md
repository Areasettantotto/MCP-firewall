# RC6.4 dashboard audit outcomes

The approvals page and the audit page use the same Italian labels. On the audit page, combine a decision filter with the outcome selector to review the last 100 calls. For example, choose ASK and **Errore tecnico** to find errors recorded under ASK. Inspect the audit before retrying an uncertain call.

| Label | Stored signal |
| --- | --- |
| Bloccata | BLOCK, including calls stopped before dispatch |
| Scaduta | TIMEOUT while waiting for approval |
| Eseguita | ALLOW or ASK without an error |
| Rifiutata | ASK with an error starting with the proxy marker `MCP error -32004:` |
| Errore tecnico | Any other ALLOW or ASK error, including tool failures after approval |

The rejection marker also covers pending approvals interrupted by a disconnect. It cannot identify an operator, agent or caller. A request cancelled before reaching the proxy creates no proxy audit entry. An interrupted response does not establish whether a dispatched tool finished.

The dashboard projects both local and Supabase rows before storing them in UI state. It shows public tool names, the two known demo order IDs where applicable, timing, row IDs and fixed explanations. It omits arbitrary historical arguments, raw errors and operator reasons. Pending reviews still show the information needed for approval. This display change leaves existing database rows, administrative API responses and daily summary counts unchanged. Historical records may still contain private information. Restrict administrative access accordingly.

Run `npm test` and `npm run build` from the repository root. The [operator guide](RC6-Codex-Operator.md) includes synthetic calls for checking dashboard outcomes.
