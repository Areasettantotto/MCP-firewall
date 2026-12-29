import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "./config.js";
import type { Invocation } from "./audit.js";
import { sendApprovalRequest, updateApprovalMessage } from "./telegram.js";

const context = z.strictObject({
  collection: z.union([z.literal("demo-v1"), z.string().regex(/^lab-[a-z0-9][a-z0-9-]{0,26}$/)]),
  revision: z.uuid(),
});
const review = z.discriminatedUnion("tool_name", [
  context.extend({ tool_name: z.literal("filesystem__list_directory") }),
  context.extend({
    tool_name: z.literal("filesystem__read_text_file"),
    file_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$/),
    bytes: z.number().int().min(0).max(65536),
  }),
]);

export const choice = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(500).optional(),
    review: review.optional(),
  })
  .strict();
type Outcome = { decision: "approved" | "rejected" | "timeout"; reason?: string };
type Row = Invocation & { id: string; status: "pending"; created_at: string };
export type Source = "Dashboard" | "Telegram" | "Proxy";
type Entry = { row: Row; finish: (value: Outcome, source: Source) => Promise<boolean> };
const waiting = new Map<string, Entry>();
export const pending = () => Array.from(waiting.values(), (e) => e.row);
export async function decide(id: string, value: z.infer<typeof choice>, source: Source = "Dashboard") {
  const entry = waiting.get(id);
  if (!entry) return false;
  const { row } = entry;
  const filesystem = row.tool_name.startsWith("filesystem__");
  if (value.review) {
    if (!filesystem || value.review.tool_name !== row.tool_name) return false;
    const { tool_name, ...seen } = value.review;
    if (Object.keys(seen).length !== Object.keys(row.arguments_json).length ||
        !Object.entries(seen).every(([key, field]) => row.arguments_json[key] === field)) return false;
  } else if (filesystem && row.arguments_json.collection !== "demo-v1" && value.decision === "approved") {
    return false;
  }
  // Never persist or forward the confirmation context or a Filesystem refusal reason.
  return entry.finish(filesystem ? { decision: value.decision } : value, source);
}

const duration = 90_000;
export async function ask(input: Invocation, signal: AbortSignal): Promise<Outcome> {
  signal.throwIfAborted();
  if (input.tool_name.startsWith("filesystem__") && waiting.size >= 5)
    throw new Error("Limite richieste in attesa");
  const id = randomUUID();
  const deadline = Date.now() + duration;
  const row: Row = { ...input, id, status: "pending", created_at: new Date().toISOString() };
  if (input.tool_name.startsWith("filesystem__")) {
    row.arguments_json = Object.freeze({ ...input.arguments_json });
    Object.freeze(row);
  }
  // Register before publishing so an immediate decision cannot race the insert.
  const inserted = db
    ? Promise.resolve(db.from("pending_approvals").insert(row).throwOnError())
    : Promise.resolve();
  return new Promise<Outcome>((resolve, reject) => {
    const cancel = () => {
      void finish({ decision: "rejected", reason: "Richiesta interrotta" }, "Proxy");
    };
    const timer = setTimeout(() => {
      void finish({ decision: "timeout" }, "Proxy");
    }, duration);
    const cleanup = () => {
      waiting.delete(id);
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    };
    async function finish(result: Outcome, source: Source) {
      if (!waiting.has(id)) return false;
      if (row.tool_name.startsWith("filesystem__") && source === "Telegram") return false;
      cleanup(); // Claim the decision before the first await.
      const late = Date.now() >= deadline && result.decision !== "timeout";
      if (late) result = { decision: "timeout" };
      try {
        await inserted;
        if (db) {
          await db
            .from("pending_approvals")
            .update({
              status: result.decision,
              reason: null,
              arguments_json: {},
              decided_at: new Date().toISOString(),
            })
            .eq("id", id)
            .eq("status", "pending")
            .select("id")
            .single()
            .throwOnError();
        }
        resolve(result);
        void updateApprovalMessage(id, result.decision, source);
        return !late;
      } catch {
        void updateApprovalMessage(id, "failed", source);
        reject(new Error("Impossibile salvare la decisione"));
        return false;
      }
    }
    waiting.set(id, { row, finish });
    inserted.then(
      () => {
        if (waiting.has(id)) void sendApprovalRequest(row);
      },
      () => {
        cleanup();
        reject(new Error("Impossibile creare l’approvazione"));
      },
    );
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

// Recover abandoned rows after a restart or a transient database failure.
export async function expireStale() {
  if (!db) return;
  const { error } = await db
    .from("pending_approvals")
    .update({
      status: "timeout",
      arguments_json: {},
      reason: null,
      decided_at: new Date().toISOString(),
    })
    .eq("status", "pending")
    .lt("created_at", new Date(Date.now() - duration - 10_000).toISOString());
  if (error) console.error("Pulizia approvazioni fallita");
}
