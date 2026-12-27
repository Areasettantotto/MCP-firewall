import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

// Exercise supabase-js against a local PostgREST double. Never use .env credentials.
test("Supabase JS: cache, inserimento, decisione atomica e audit", { timeout: 10000 }, async (t) => {
  const calls = [];
  const rest = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const url = new URL(req.url, "http://localhost");
    const table = url.pathname.split("/").pop();
    const data = body ? JSON.parse(body) : undefined;
    calls.push({ table, url, method: req.method, data });
    res.setHeader("Content-Type", "application/json");
    if (table === "policies") {
      res.setHeader("Content-Range", "0-0/1");
      res.end(
        JSON.stringify([
          {
            id: "00000000-0000-4000-8000-000000000001",
            created_at: "2026-01-01T00:00:00Z",
            tool_pattern: "write_*", action: "block", enabled: true, max_calls_per_min: 5,
          },
        ]),
      );
    } else if (table === "audit_logs" && req.method === "GET") {
      // Simulate a Data API cap smaller than the requested page.
      const offset = Number(url.searchParams.get("offset") ?? 0);
      res.setHeader("Content-Range", offset + "-" + offset + "/2");
      res.end(
        JSON.stringify([
          {
            tool_name: "write_one",
            created_at: new Date(Date.now() - 10000).toISOString(),
            decision: "ask",
            latency_ms: offset ? 15 : 5,
            error_message: offset ? "MCP error -32004: Richiesta rifiutata" : null,
          },
        ]),
      );
    } else if (req.method === "PATCH") {
      res.end(JSON.stringify({ id: url.searchParams.get("id")?.slice(3) }));
    } else {
      res.writeHead(201);
      res.end();
    }
  }).listen(0, "127.0.0.1");
  t.after(() => rest.close());
  await once(rest, "listening");
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "",
    TELEGRAM_CHAT_ID: "",
    TELEGRAM_DAILY_SUMMARY_HOUR: "",
    MCP_API_KEY: "test",
    MCP_APPROVAL_KEY: "admin",
    NODE_ENV: "test",
    SUPABASE_URL: "http://127.0.0.1:" + rest.address().port,
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  });
  const { policyFor } = await import("../packages/proxy/dist/policy.js");
  const { ask, pending, decide, expireStale } = await import("../packages/proxy/dist/approvals.js");
  const { audit, getDailySummaryStats } = await import("../packages/proxy/dist/audit.js");
  const results = await Promise.all([policyFor("write_one"), policyFor("write_two")]);
  assert.deepEqual(
    results.map((r) => r.action),
    ["block", "block"],
  );
  assert.equal((await policyFor("write_three")).max_calls_per_min, 5);
  assert.equal(calls.length, 1);
  const input = {
    tool_name: "cancella_ordine",
    arguments_json: { ordineId: "ORD-102", motivo: "sentinel-note" },
  };
  const request = ask(input, new AbortController().signal);
  const id = pending()[0].id;
  assert.deepEqual(
    await Promise.all([decide(id, { decision: "approved", reason: "sentinel-reason" }), decide(id, { decision: "rejected" })]),
    [true, false],
  );
  assert.equal((await request).decision, "approved");
  assert.equal(calls[1].data.status, "pending");
  assert.equal(calls[2].url.searchParams.get("status"), "eq.pending");
  assert.equal(calls[2].data.status, "approved");
  assert.deepEqual(calls[1].data.arguments_json, input.arguments_json);
  assert.deepEqual(calls[2].data.arguments_json, {});
  assert.equal(calls[2].data.reason, null);
  audit({ ...input, decision: "ask", is_error: true, error_message: "sentinel-error", latency_ms: 25 });
  for (let i = 0; i < 50 && calls.length < 4; i++) await sleep(20);
  assert.equal(calls[3].table, "audit_logs");
  assert.equal(calls[3].data.latency_ms, 25);
  assert.deepEqual(calls[3].data.arguments_json, { ordineId: "ORD-102" });
  assert.doesNotMatch(JSON.stringify(calls[3].data), /sentinel/);
  const since = new Date(Date.now() - 86400000).toISOString();
  const stats = await getDailySummaryStats(since);
  assert.equal(stats.total, 2);
  assert.equal(stats.counts.ask, 1);
  assert.equal(stats.counts.rejected, 1);
  assert.equal(stats.averageLatencyMs, 10);
  assert.equal(calls[4].url.searchParams.getAll("created_at")[0], "gte." + since);
  assert.equal(calls[5].url.searchParams.get("offset"), "1");
  assert.deepEqual(stats.topTools, [["altro", 2]]);
  await expireStale();
  assert.equal(calls[6].url.searchParams.get("status"), "eq.pending");
  assert.match(calls[6].url.searchParams.get("created_at"), /^lt\./);
  assert.equal(calls[6].data.status, "timeout");
  assert.deepEqual(calls[6].data.arguments_json, {});
  assert.equal(calls[6].data.reason, null);
});
