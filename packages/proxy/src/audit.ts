import { randomUUID } from "node:crypto";
import { db } from "./config.js";

export type Invocation = { tool_name: string; arguments_json: Record<string, unknown> };
export type Decision = "allow" | "ask" | "block" | "timeout";
type Event = Invocation & {
  decision: Decision;
  latency_ms: number;
  is_error: boolean;
  error_message: string | null;
};
export const recent: (Event & { id: string; created_at: string })[] = [];

export const DAY_MS = 86_400_000;
export const REJECTION_CODE = -32004;
type Metric = { time: number; tool: string; decision: Decision | "rejected"; latency: number };
// Keep the full day independent of the dashboard's 100 rows, without payloads or error text.
const metrics: Metric[] = [];
let firstMetric = 0;
function trimMetrics(now: number) {
  while (firstMetric < metrics.length && metrics[firstMetric].time < now - DAY_MS) firstMetric++;
  // Compact in batches instead of shifting the whole day on every call.
  if (firstMetric >= 1024 || firstMetric === metrics.length) {
    metrics.splice(0, firstMetric);
    firstMetric = 0;
  }
}

function metric(
  row: Pick<Event, "tool_name" | "decision" | "latency_ms" | "error_message"> & { created_at: string },
): Metric {
  // ASK is also used when an approved tool subsequently fails.
  const rejected =
    row.decision === "ask" && row.error_message?.startsWith("MCP error " + REJECTION_CODE + ":");
  return {
    time: Date.parse(row.created_at),
    tool: displayTool(row.tool_name),
    decision: rejected ? "rejected" : row.decision,
    latency: row.latency_ms,
  };
}

export async function getDailySummaryStats(sinceIso: string) {
  const start = Date.parse(sinceIso);
  if (!Number.isFinite(start)) throw new Error("Inizio del riepilogo non valido");
  const end = Date.now();
  const counts = { allow: 0, ask: 0, rejected: 0, block: 0, timeout: 0 };
  const tools = new Map<string, number>();
  let total = 0,
    sum = 0;
  function add(row: Metric) {
    if (row.time < start || row.time > end) return;
    total++;
    sum += row.latency;
    counts[row.decision]++;
    tools.set(row.tool, (tools.get(row.tool) ?? 0) + 1);
  }
  if (!db) {
    trimMetrics(end);
    for (let i = firstMetric; i < metrics.length; i++) add(metrics[i]);
  } else {
    // Bound the window and order ties by UUID while paging through the Data API.
    let offset = 0;
    let totalRows: number | null = null;
    do {
      const { data, count } = await db
        .from("audit_logs")
        .select(
          "created_at,tool_name,decision,latency_ms,error_message",
          offset === 0 ? { count: "exact" } : {},
        )
        .gte("created_at", sinceIso)
        .lte("created_at", new Date(end).toISOString())
        .order("created_at")
        .order("id")
        .range(offset, offset + 499)
        .throwOnError();
      totalRows ??= count;
      if (!data.length) {
        if (totalRows !== null && offset < totalRows) throw new Error("Audit incompleto");
        break;
      }
      for (const row of data) add(metric(row));
      offset += data.length;
      if (totalRows === null && data.length < 500) break;
    } while (totalRows === null || offset < totalRows);
  }
  const topTools = [...tools].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, 3);
  return { total, counts, topTools, averageLatencyMs: total ? Math.round(sum / total) : 0 };
}

// Only retain known public tool names. Never copy
// arbitrary client input into history, external notifications or summaries.
export function displayTool(name: string) {
  if (name === "filesystem__list_directory" || name === "filesystem__read_text_file") return name;
  if (name === "time__get_current_time" || name === "time__convert_time") return name;
  return name === "verifica_stato_ordine" || name === "cancella_ordine" ? name : "altro";
}

export function demoOrder(args: Invocation["arguments_json"]) {
  const id = args.ordineId;
  return id === "ORD-101" || id === "ORD-102" ? id : undefined;
}

function auditError(event: Event & { rejected?: boolean }) {
  if (!event.is_error) return null;
  if (event.decision === "timeout") return "Tempo di approvazione scaduto";
  if (event.decision === "block") return "Chiamata bloccata";
  if (event.decision === "ask" && event.rejected)
    return "MCP error " + REJECTION_CODE + ": Richiesta rifiutata";
  if (event.error_message === "Ordine inesistente") return "Ordine inesistente";
  return "Errore del tool";
}

export function audit(event: Event & { rejected?: boolean }) {
  const ordineId = event.tool_name === "verifica_stato_ordine" || event.tool_name === "cancella_ordine"
    ? demoOrder(event.arguments_json) : undefined;
  const row = {
    id: randomUUID(),
    created_at: new Date().toISOString(),
    tool_name: displayTool(event.tool_name),
    arguments_json: ordineId ? { ordineId } : {},
    decision: event.decision,
    latency_ms: event.latency_ms,
    is_error: event.is_error,
    error_message: auditError(event),
  };
  if (!db) {
    trimMetrics(Date.now());
    metrics.push(metric(row));
    recent.unshift(row);
    recent.length = Math.min(100, recent.length);
    return;
  }
  setImmediate(() => {
    void Promise.resolve(db!.from("audit_logs").insert(row).throwOnError()).catch(() =>
      console.error("Scrittura audit fallita"),
    );
  });
}
