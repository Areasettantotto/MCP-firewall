import { McpError, type CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import { downstream } from "./downstream.js";
import { policyFor, take, unchangedApproval } from "./policy.js";
import { ask } from "./approvals.js";
import { audit, REJECTION_CODE, type Decision } from "./audit.js";

export async function invoke(params: CallToolRequest["params"], signal: AbortSignal) {
  const start = performance.now();
  const filesystem = downstream.id === "filesystem";
  if (filesystem) params = { name: params.name, arguments: { ...params.arguments } };
  const input = { tool_name: params.name, arguments_json: filesystem ? {} : params.arguments ?? {} };
  let decision: Decision = "block";
  let error: string | null = null;
  let rejected = false;
  try {
    if (filesystem && !take("filesystem__requests", 120))
      throw new McpError(-32001, "Limite per minuto superato");
    downstream.validate?.(params);
    const policy = await policyFor(params.name);
    if (!take(params.name, policy.max_calls_per_min))
      throw new McpError(-32001, "Limite per minuto superato");
    if (policy.action === "block") throw new McpError(-32002, "Chiamata bloccata dalla policy");
    const prepared = downstream.prepare?.(params, signal, policy.action);
    if (prepared) signal = prepared.signal;
    decision = policy.action;
    if (decision === "ask") {
      const review = prepared ? { ...input, arguments_json: prepared.approval } : input;
      const outcome = await ask(review, signal).catch((cause) => {
        decision = "block";
        throw cause;
      });
      if (outcome.decision === "timeout") {
        decision = "timeout";
        throw new McpError(-32003, "Tempo di approvazione scaduto (90s)");
      }
      if (outcome.decision === "rejected") {
        rejected = true;
        throw new McpError(
          REJECTION_CODE,
          !filesystem && outcome.reason ? "Richiesta rifiutata — " + outcome.reason : "Richiesta rifiutata",
        );
      }
      decision = "block";
      const current = await policyFor(params.name, true);
      if (!unchangedApproval(policy, current))
        throw new McpError(-32002, "Policy modificata o bloccata. Ripetere la richiesta");
      signal.throwIfAborted();
      decision = "ask";
    }
    signal.throwIfAborted();
    const result = prepared ? await prepared.dispatch() : await downstream.callTool(params, signal);
    if (result.isError)
      error = result.content.find((c) => c.type === "text")?.text || "Errore del tool";
    return result;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Errore interno";
    throw cause instanceof McpError ? cause : new McpError(-32603, error);
  } finally {
    audit({
      ...input,
      decision,
      latency_ms: Math.round(performance.now() - start),
      is_error: error !== null,
      error_message: error,
      rejected,
    });
  }
}
