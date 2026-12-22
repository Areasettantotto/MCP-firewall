import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { randomUUID } from "node:crypto";

Object.assign(process.env, {
  SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_URL: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  MCP_API_KEY: "test",
  MCP_APPROVAL_KEY: "admin",
  NODE_ENV: "test",
  TELEGRAM_BOT_TOKEN: "123:test",
  TELEGRAM_CHAT_ID: "-12345",
  TELEGRAM_DAILY_SUMMARY_HOUR: "",
});

const { parseCallbackData, startTelegram, formatDailySummary } = await import(
  "../packages/proxy/dist/telegram.js"
);
const { ask, decide, pending } = await import("../packages/proxy/dist/approvals.js");
const { audit, getDailySummaryStats, DAY_MS, recent } = await import("../packages/proxy/dist/audit.js");

const input = {
  tool_name: "test_<ordine>",
  arguments_json: { token: "nascosto", value: "x".repeat(5000) },
};
const message = { message_id: 12, chat: { id: -12345 } };
const json = (result) => Response.json({ ok: true, result });

function mockTelegram(t, send) {
  const calls = [];
  const polls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.match(url, /^https:\/\/api\.telegram\.org\/bot123:test\//);
    const method = url.split("/").at(-1);
    const body = JSON.parse(init.body);
    if (method === "getUpdates") {
      const poll = Promise.withResolvers();
      polls.push({ ...poll, body, signal: init.signal });
      init.signal.addEventListener("abort", () => poll.reject(init.signal.reason), { once: true });
      return poll.promise;
    }
    calls.push({ method, body });
    if (method === "sendMessage") return send ? send(body) : json(message);
    return json(true);
  });
  const stop = startTelegram(decide);
  t.after(stop);
  return { calls, polls, stop };
}

test("callback con UUID e azione esatta", () => {
  const id = randomUUID();
  assert.deepEqual(parseCallbackData("approve:" + id), { id, decision: "approved" });
  assert.deepEqual(parseCallbackData("reject:" + id), { id, decision: "rejected" });
  for (const data of [undefined, "approve:", "approve:other", "yes:" + id, "reject:" + id + ":extra"])
    assert.equal(parseCallbackData(data), null);
});

test(
  "chat autorizzata, offset, decisione condivisa e rimozione dei pulsanti",
  { timeout: 3000 },
  async (t) => {
    const { calls, polls, stop } = mockTelegram(t);
    const outcome = ask(input, new AbortController().signal);
    const [{ id }] = pending();
    await flush();
    const request = calls[0].body;
    assert.equal(request.chat_id, "-12345");
    assert.match(request.text, /&lt;ordine&gt;/);
    assert(!request.text.includes("nascosto"));
    assert(request.text.length < 1500 && request.text.includes("…"));
    assert.deepEqual(
      request.reply_markup.inline_keyboard[0].map((b) => b.callback_data),
      ["approve:" + id, "reject:" + id],
    );
    const callback = { id: "q1", message, data: "approve:" + id };
    polls[0].resolve(
      json([
        {
          update_id: 5,
          callback_query: { ...callback, from: { id: -12345 }, message: { chat: { id: 12345 } } },
        },
        { update_id: 6, message: { chat: { id: -123456 }, text: "/stats" } },
        { update_id: 7, callback_query: { id: "q2", data: "reject:" + id } },
        { update_id: 8, callback_query: { ...callback, data: "wrong:" + id } },
      ]),
    );
    await flush();
    assert.equal(calls.length, 1);
    assert.equal(pending().length, 1);
    assert.equal(polls[1].body.offset, 9);
    polls[1].resolve(json([{ update_id: 9, callback_query: callback }]));
    await flush();
    assert.equal((await outcome).decision, "approved");
    assert.equal(await decide(id, { decision: "rejected" }), false);
    assert.equal(calls.find((c) => c.method === "answerCallbackQuery").body.callback_query_id, "q1");
    const edit = calls.find((c) => c.method === "editMessageText").body;
    assert.deepEqual(edit.reply_markup.inline_keyboard, []);
    assert.equal(edit.message_id, 12);
    assert.match(edit.text, /Approvato via Telegram alle \d\d:\d\d/);
    stop();
    assert(polls.at(-1).signal.aborted);
  },
);

test("risposta dashboard prima della consegna e timeout automatico", async (t) => {
  const delivery = Promise.withResolvers();
  const { calls } = mockTelegram(t, () => delivery.promise.then(() => json(message)));
  const outcome = ask(input, new AbortController().signal);
  await flush();
  assert(await decide(pending()[0].id, { decision: "rejected" }));
  assert.equal((await outcome).decision, "rejected");
  assert.equal(calls.length, 1);
  delivery.resolve();
  await flush();
  assert.match(calls[1].body.text, /Rifiutato via Dashboard/);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const expired = ask(input, new AbortController().signal);
  await flush();
  t.mock.timers.tick(90000);
  assert.equal((await expired).decision, "timeout");
  await flush();
  assert.match(calls.at(-1).body.text, /Tempo scaduto/);
});

test("riepilogo su comando e alle 20 locali, anche oltre i 100 eventi della dashboard", async (t) => {
  const now = new Date(2026, 1, 1, 19, 59, 59).getTime();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: now - DAY_MS - 1 });
  function record(tool_name, decision, error_message = null) {
    audit({
      tool_name,
      decision,
      arguments_json: {},
      error_message,
      is_error: !!error_message,
      latency_ms: 10,
    });
  }
  record("vecchio", "allow");
  t.mock.timers.setTime(now);
  const { calls, polls } = mockTelegram(t);
  const empty = await getDailySummaryStats(new Date(now - DAY_MS).toISOString());
  assert.equal(empty.total, 0);
  assert.match(formatDailySummary(empty), /Latenza media: 0 ms/);
  for (let i = 0; i < 101; i++) record("read", "allow");
  record("write", "ask");
  record("write", "ask", "MCP error -32004: Richiesta rifiutata");
  record("write", "ask", "Errore del tool");
  record("other", "block");
  record("other", "timeout");
  record("last", "timeout");
  assert.equal(recent.length, 100);
  const stats = await getDailySummaryStats(new Date(now - DAY_MS).toISOString());
  assert.equal(stats.total, 107);
  assert.deepEqual(stats.counts, { allow: 101, ask: 2, rejected: 1, block: 1, timeout: 2 });
  assert.deepEqual(stats.topTools, [
    ["read", 101],
    ["write", 3],
    ["other", 2],
  ]);
  polls[0].resolve(
    json(
      ["/stats", "/riepilogo"].map((text, index) => ({
        update_id: index + 1,
        message: { ...message, text },
      })),
    ),
  );
  await flush();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(calls.length, 3);
  for (const { body } of calls) {
    assert.equal(body.text, formatDailySummary(stats));
    assert.match(body.text, /ASK approvate: 2\nREJECTED: 1/);
    assert.match(body.text, /Latenza media: 10 ms/);
  }
  t.mock.timers.tick(DAY_MS);
  await flush();
  assert.equal(calls.length, 4);
  assert.match(calls[3].body.text, /Chiamate totali: 0/);
});

test("un errore di Telegram non impedisce la decisione via dashboard né espone segreti", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args.join(" ")));
  const { calls } = mockTelegram(t, () => {
    throw new Error("https://api.telegram.org/bot123:test/sendMessage");
  });
  const result = ask(input, new AbortController().signal);
  await flush();
  assert.equal(await decide(pending()[0].id, { decision: "approved" }), true);
  assert.equal((await result).decision, "approved");
  assert.equal(warnings.length, 1);
  assert(!warnings[0].includes("123:test"));
  assert.equal(calls.length, 1);
});

test("Telegram approval cannot override a new BLOCK", { timeout: 3000 }, async (t) => {
  const { invoke } = await import("../packages/proxy/dist/invoke.js");
  const { downstream } = await import("../packages/proxy/dist/downstream.js");
  const { localRules } = await import("../packages/proxy/dist/policy.js");
  const dispatch = t.mock.method(downstream, "callTool");
  const { polls } = mockTelegram(t);
  const rule = localRules.find((row) => row.action === "ask");
  const result = invoke({ name: rule.tool_pattern }, new AbortController().signal);
  await flush();
  const [{ id }] = pending();
  rule.action = "block";
  const callback = { id: "q", message, data: "approve:" + id };
  polls[0].resolve(json([{ update_id: 1, callback_query: callback }]));
  await assert.rejects(result, /Policy modificata/);
  assert.equal(dispatch.mock.callCount(), 0);
  assert.equal(recent[0].decision, "block");
});
