// Treat historical rows as untrusted. Only this projection enters dashboard state.
const tools = new Set([
  "verifica_stato_ordine", "cancella_ordine", "time__get_current_time", "time__convert_time",
  "filesystem__list_directory", "filesystem__read_text_file",
]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const outcomes = {
  success: ["Eseguita", "Il tool ha completato la chiamata."],
  rejected: ["Rifiutata", "La richiesta di approvazione è stata rifiutata o interrotta."],
  blocked: ["Bloccata", "Il proxy ha impedito l’esecuzione della chiamata."],
  expired: ["Scaduta", "È terminato il tempo disponibile per l’approvazione."],
  failure: ["Errore tecnico", "La chiamata ha restituito un errore."],
} as const;

export function projectAudit(rows: unknown) {
  if (!Array.isArray(rows)) throw new Error();
  return rows.map((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error();
    const row = input as Record<string, unknown>;
    const { id, created_at, decision, latency_ms, is_error, error_message, arguments_json } = row;
    if (typeof id !== "string" || !uuid.test(id) ||
        typeof created_at !== "string" || !Number.isFinite(Date.parse(created_at)) ||
        typeof latency_ms !== "number" || !Number.isSafeInteger(latency_ms) || latency_ms < 0 ||
        typeof is_error !== "boolean" ||
        (decision !== "allow" && decision !== "ask" && decision !== "block" && decision !== "timeout"))
      throw new Error();

    const tool = typeof row.tool_name === "string" && tools.has(row.tool_name) ? row.tool_name : "altro";
    const order = (tool === "verifica_stato_ordine" || tool === "cancella_ordine") &&
      arguments_json && typeof arguments_json === "object" && "ordineId" in arguments_json
      ? arguments_json.ordineId : null;
    // Match the proxy's summary marker. Never infer a refusal from free text.
    const outcome: keyof typeof outcomes = decision === "block" ? "blocked"
      : decision === "timeout" ? "expired"
      : !is_error ? "success"
      : decision === "ask" && typeof error_message === "string" &&
        error_message.startsWith("MCP error -32004:") ? "rejected" : "failure";
    return {
      id, created_at: new Date(created_at).toISOString(), tool_name: tool, decision, latency_ms,
      order: order === "ORD-101" || order === "ORD-102" ? order : null,
      outcome,
    };
  });
}
export type Log = ReturnType<typeof projectAudit>[number];
