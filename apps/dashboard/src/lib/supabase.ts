import { projectAudit, type Log } from "./audit";
import { parseRuntime, type Runtime } from "./publication";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const incomplete = !!url !== !!publicKey;
export const supabase = url && publicKey ? createClient(url, publicKey) : null;
export const endpoint = process.env.NEXT_PUBLIC_PROXY_URL!.replace(/\/$/, "");

export const approvalStorageKey = "firewall-approval:" + endpoint;

export type Action = "allow" | "ask" | "block";
export type Rule = {
  id: string;
  tool_pattern: string;
  action: Action;
  enabled: boolean;
  max_calls_per_min: number;
};
export type RequestRow = { id: string; tool_name: string; arguments_json: unknown; created_at: string };
export type Data = { runtime: Runtime | null; queue: RequestRow[]; audit: Log[]; policies: Rule[] };

class RequestFailure extends Error {
  constructor(readonly status: number) {
    super();
  }
}

export function message(e: unknown) {
  if (e instanceof RequestFailure) {
    switch (e.status) {
      case 401: return "Chiave non valida. Inseriscila in Connessione.";
      case 403: return "Accesso negato. Verifica le autorizzazioni.";
      case 409: return "Richiesta non più valida. Aggiorna la coda e verifica la revisione attiva.";
      case 400: case 413: return "Richiesta non valida. Controlla i dati inseriti.";
    }
  }
  if (e instanceof TypeError) return "Connessione non riuscita. Verifica il proxy e la rete.";
  if (e instanceof DOMException && e.name === "TimeoutError") return "Tempo di risposta scaduto.";
  return "Operazione fallita. Aggiorna la pagina e riprova.";
}

export async function api(path: string, method = "GET", data?: unknown) {
  const token = sessionStorage.getItem(approvalStorageKey);
  const headers = new Headers();
  if (token) headers.set("Authorization", "Bearer " + token);
  if (data) headers.set("Content-Type", "application/json");
  const result = await fetch(endpoint + "/api/" + path, {
    method,
    headers,
    body: JSON.stringify(data),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!result.ok) throw new RequestFailure(result.status);
  if (method === "GET") return result.json();
}

export async function readData(): Promise<Data> {
  // An unavailable proxy must not hide RLS-protected audit or policy data.
  const runtimeRequest = api("runtime").then(parseRuntime).catch(() => null);
  if (!supabase) {
    const [queue, audit, policies, runtime] = await Promise.all([
      api("pending_approvals"), api("audit_logs"), api("policies"), runtimeRequest,
    ]);
    return { queue, audit: projectAudit(audit), policies, runtime };
  }
  const [queue, audit, policies, runtime] = await Promise.all([
    supabase.from("pending_approvals").select("*").eq("status", "pending").order("created_at"),
    supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(100),
    supabase.from("policies").select("*").order("created_at", { ascending: false }),
    runtimeRequest,
  ]);
  if (queue.error || audit.error || policies.error) throw queue.error || audit.error || policies.error;
  return { runtime, queue: queue.data, audit: projectAudit(audit.data), policies: policies.data };
}

export async function writeRule(id?: string, patch?: Partial<Omit<Rule, "id">>) {
  if (!supabase) {
    await api(id ? "policies/" + id : "policies", !id ? "POST" : patch ? "PATCH" : "DELETE", patch);
    return;
  }
  const table = supabase.from("policies");
  const query = !id
    ? table.insert(patch!)
    : patch
      ? table.update(patch).eq("id", id)
      : table.delete().eq("id", id);
  await query.select("id").single().throwOnError();
}
