import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { telegram } from "./config.js";
import { DAY_MS, demoOrder, displayTool, getDailySummaryStats, type Invocation } from "./audit.js";
import type { decide, Source } from "./approvals.js";

type Status = "approved" | "rejected" | "timeout" | "failed";
type Sender = { id: number; is_bot: boolean };
type Message = {
  message_id: number;
  chat: { id: number; type: string };
  from?: Sender;
  text?: string;
};
type Update = {
  update_id: number;
  message?: Message;
  callback_query?: { id: string; from: Sender; data?: string; message?: Message };
};

class TelegramError extends Error {
  constructor(
    readonly code: number,
    readonly retryAfter = 0,
  ) {
    super("Telegram HTTP " + code);
  }
}

// Never log fetch exceptions, request URLs, payloads or tokens.
function warn(action: string, error: unknown) {
  console.warn(
    "Telegram — " + action,
    error instanceof TelegramError ? error.code : "operazione fallita",
  );
}

async function api<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
  if (!telegram) throw new Error("Telegram disabilitato");
  const deadline = AbortSignal.timeout(method === "getUpdates" ? 35000 : 8000);
  const response = await fetch("https://api.telegram.org/bot" + telegram.token + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  const result = await response.json();
  if (!response.ok || !result.ok)
    throw new TelegramError(result.error_code ?? response.status, result.parameters?.retry_after);
  return result.result;
}

// Store the in-flight delivery too. A dashboard decision can precede sendMessage's reply.
type Delivery = { messageId: number; text: string };
const messages = new Map<string, Promise<Delivery | undefined>>();

export function sendApprovalRequest(approval: Invocation & { id: string }) {
  if (!telegram) return;
  const { chatId } = telegram;
  const tool = displayTool(approval.tool_name);
  const order = demoOrder(approval.arguments_json);
  // Keep unrecognized requests on the dashboard for review.
  if ((tool !== "verifica_stato_ordine" && tool !== "cancella_ordine") || !order) return;
  const delivery = (async () => {
    const hidden = Object.keys(approval.arguments_json).some((key) => key !== "ordineId");
    const text =
      "🛡 <b>Richiesta MCP</b>\nTool <code>" + tool + "</code>" +
      "\nOrdine: " + order +
      (hidden ? "\nAltri parametri omessi. Controlla la dashboard prima di decidere." : "");
    const sent = await api<Message>("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ Approva", callback_data: "approve:" + approval.id },
            { text: "❌ Rifiuta", callback_data: "reject:" + approval.id },
          ],
        ],
      },
    });
    return { messageId: sent.message_id, text };
  })().catch((error) => {
    warn("invio richiesta", error);
    return undefined;
  });
  messages.set(approval.id, delivery);
  return delivery;
}

export async function updateApprovalMessage(id: string, status: Status, source: Source) {
  if (!telegram) return;
  const delivery = messages.get(id);
  messages.delete(id);
  const time = new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const sent = await delivery;
  if (!sent) return;
  const label = {
    approved: "✅ Approvato via " + source,
    rejected: source === "Proxy" ? "⛔ Richiesta interrotta" : "❌ Rifiutato via " + source,
    timeout: "⌛ Tempo scaduto",
    failed: "⚠️ Decisione non salvata",
  }[status];
  try {
    await api("editMessageText", {
      chat_id: telegram.chatId,
      message_id: sent.messageId,
      parse_mode: "HTML",
      text: sent.text + "\n<b>" + label + " alle " + time + "</b>",
      reply_markup: { inline_keyboard: [] },
    });
  } catch (error) {
    warn("aggiornamento messaggio", error);
  }
}

export function parseCallbackData(data?: string) {
  const match = /^(approve|reject):([^:]+)$/.exec(data ?? "");
  if (!match || !z.uuid().safeParse(match[2]).success) return null;
  return {
    id: match[2],
    decision: match[1] === "approve" ? ("approved" as const) : ("rejected" as const),
  };
}

export function formatDailySummary(stats: Awaited<ReturnType<typeof getDailySummaryStats>>) {
  const { counts, total, topTools, averageLatencyMs } = stats;
  return [
    "📊 MCP Firewall · ultime 24 ore",
    "Chiamate totali: " + total,
    "ALLOW: " + counts.allow,
    "ASK approvate: " + counts.ask,
    "REJECTED: " + counts.rejected,
    "BLOCK: " + counts.block,
    "TIMEOUT: " + counts.timeout,
    "Latenza media: " + averageLatencyMs + " ms",
    "",
    "Top 3 tool",
    ...topTools.map(
      ([tool, count], i) => i + 1 + ". " + displayTool(tool) + " · " + count,
    ),
    ...(total ? [] : ["Nessuna chiamata registrata"]),
  ].join("\n");
}

async function sendSummary() {
  if (!telegram) return;
  let text: string;
  try {
    text = formatDailySummary(await getDailySummaryStats(new Date(Date.now() - DAY_MS).toISOString()));
  } catch (error) {
    warn("lettura audit", error);
    text = "Riepilogo non disponibile. Verifica l’accesso del proxy ad audit_logs.";
  }
  await api("sendMessage", {
    chat_id: telegram.chatId,
    text,
    link_preview_options: { is_disabled: true },
  });
}

async function handleUpdate(update: Update, resolve: typeof decide) {
  if (!telegram) return;
  const query = update.callback_query;
  const message = query ? query.message : update.message;
  const sender = query ? query.from : message?.from;
  if (
    message?.chat?.type !== "private" ||
    String(message.chat.id) !== telegram.chatId ||
    sender?.is_bot !== false ||
    String(sender.id) !== telegram.chatId
  ) return;
  if (query) {
    const parsed = parseCallbackData(query.data);
    if (!parsed) return;
    const sent = await messages.get(parsed.id);
    const ok = sent && sent.messageId === message.message_id &&
      await resolve(parsed.id, { decision: parsed.decision }, "Telegram");
    await api("answerCallbackQuery", {
      callback_query_id: query.id,
      text: ok ? "Decisione registrata" : "Richiesta scaduta o non disponibile",
    });
  } else if (/^\/(riepilogo|stats)(?:@\w+)?$/i.test(message.text?.trim() ?? "")) {
    await sendSummary();
  }
}

async function poll(resolve: typeof decide, signal: AbortSignal) {
  let offset = 0;
  let backoff = 1000;
  while (!signal.aborted) {
    try {
      const updates = await api<Update[]>(
        "getUpdates",
        {
          offset,
          timeout: 25,
          allowed_updates: ["message", "callback_query"],
        },
        signal,
      );
      if (!Array.isArray(updates)) throw new Error("Risposta Telegram non valida");
      backoff = 1000;
      for (const update of updates) {
        if (signal.aborted) return;
        if (update.update_id < offset) continue;
        offset = update.update_id + 1;
        // A slow summary or callback acknowledgement must not stall approvals.
        void handleUpdate(update, resolve).catch((error) => warn("gestione aggiornamento", error));
      }
      if (!updates.length) await sleep(100, undefined, { signal });
    } catch (error) {
      if (signal.aborted) return;
      warn("long polling", error);
      const retry = error instanceof TelegramError ? error.retryAfter * 1000 : 0;
      await sleep(Math.max(retry, backoff), undefined, { signal }).catch(() => {});
      backoff = Math.min(60000, backoff * 2);
    }
  }
}

export function startTelegram(resolve: typeof decide) {
  if (!telegram) return () => {};
  const { hour } = telegram;
  const controller = new AbortController();
  void poll(resolve, controller.signal);
  let timer: NodeJS.Timeout;
  function schedule() {
    // Recompute the next local wall-clock time after each run, including DST changes.
    const now = new Date();
    const next = new Date(now);
    if (now.getHours() >= hour) next.setDate(next.getDate() + 1);
    next.setHours(hour, 0, 0, 0);
    timer = setTimeout(() => {
      schedule();
      void sendSummary().catch((error) => warn("riepilogo giornaliero", error));
    }, next.getTime() - now.getTime());
    timer.unref();
  }
  schedule();
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
