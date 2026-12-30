import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tsImport } from "tsx/esm/api";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

Object.assign(process.env, {
  NODE_ENV: "test", NEXT_PUBLIC_PROXY_URL: "http://127.0.0.1:3001",
  SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "", TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "",
});
const { audit, recent, getDailySummaryStats } = await import("../packages/proxy/dist/audit.js");
const load = path => tsImport("../apps/dashboard/src/" + path, {
  parentURL: import.meta.url, tsconfig: "apps/dashboard/tsconfig.json",
});
const { projectAudit, outcomes } = await load("lib/audit.ts");
const secret = "sentinel /private/token Bearer private-key";
const row = {
  id: randomUUID(), tool_name: "filesystem__read_text_file", arguments_json: { file_id: secret },
  created_at: "2026-01-02T03:04:05.321000+01:00", decision: "ask", latency_ms: 20,
  is_error: true, error_message: secret,
};
const safe = value => assert.doesNotMatch(JSON.stringify(value), /sentinel|private|Bearer/);

test("legacy audit outcomes use decisions and the exact rejection prefix", () => {
  for (const [decision, is_error, error_message, label] of [
    ["ask", true, "MCP error -32004: " + secret, "Rifiutata"],
    ["ask", true, "MCP error -320040: " + secret, "Errore tecnico"],
    ["ask", true, "Richiesta rifiutata", "Errore tecnico"],
    ["ask", true, null, "Errore tecnico"],
    ["ask", false, null, "Eseguita"],
    ["allow", false, null, "Eseguita"],
    ["allow", true, "MCP error -32004: " + secret, "Errore tecnico"],
    ["block", true, secret, "Bloccata"],
    ["timeout", true, secret, "Scaduta"],
  ]) {
    const [log] = projectAudit([{ ...row, decision, is_error, error_message }]);
    assert.equal(outcomes[log.outcome][0], label);
    safe(log);
  }
});

test("expanded timeline shows public demo IDs only and omits old payloads and reasons", async () => {
  const module = await load("components/Timeline.tsx");
  const Timeline = module.default.default ?? module.default;
  const logs = projectAudit([row,
    { ...row, id: randomUUID(), tool_name: secret, arguments_json: { ordineId: "ORD-102" } },
    { ...row, id: randomUUID(), tool_name: "cancella_ordine", arguments_json: { ordineId: "ORD-101", reason: secret },
      error_message: "MCP error -32004: " + secret },
  ]);
  const html = renderToStaticMarkup(createElement(Timeline, { logs }));
  assert.match(html, /Rifiutata/);
  assert.match(html, /Errore tecnico/);
  assert.match(html, /ORD-101/);
  assert.doesNotMatch(html, /ORD-102|MCP error|file_id/);
  safe(html);
});

test("proxy, Supabase and network failures never render arbitrary diagnostics", async t => {
  const { api, message } = await load("lib/supabase.ts");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => null } });
  t.after(() => delete globalThis.sessionStorage);
  for (const e of [new Error(secret), new TypeError(secret), { message: secret }, secret]) safe(message(e));
  for (const status of [400, 401, 403, 409, 500]) {
    const response = new Response(secret, { status });
    const mock = t.mock.method(globalThis, "fetch", async () => response);
    await assert.rejects(api("audit_logs"), e => {
      safe([e.message, message(e)]);
      if (status === 409) assert.match(message(e), /coda/);
      return true;
    });
    assert.equal(response.bodyUsed, false);
    mock.mock.restore();
  }
});

test("dashboard, audit and daily counts agree without leaking rejected or failed payloads", async () => {
  for (const rejected of [true, false]) audit({ ...row, tool_name: secret,
    rejected, error_message: "MCP error -32004: " + secret });
  const logs = projectAudit(recent);
  assert.deepEqual(logs.map(log => log.outcome), ["failure", "rejected"]);
  const summary = await getDailySummaryStats(new Date(Date.now() - 60000).toISOString());
  assert.equal(summary.counts.rejected, 1);
  assert.equal(summary.counts.ask, 1);
  safe([logs, recent, summary]);
});

test("bridge diagnostics discard operator text, nested data and unknown exceptions", async () => {
  const { McpError } = await import("@modelcontextprotocol/sdk/types.js");
  const { failure } = await import("../packages/agent-bridge/dist/mock.js");
  for (const [code, expected] of [
    [-32001, "Rate limit exceeded."], [-32002, "Blocked by policy."],
    [-32003, "Approval expired."], [-32004, "Rejected by operator."],
  ]) {
    const reply = failure(new McpError(code, secret, { secret }));
    assert.deepEqual(reply, { isError: true, content: [{ type: "text", text: expected }] });
  }
  for (const e of [new McpError(-32603, secret), new Error(secret), { code: -32004, message: secret }]) {
    const reply = failure(e);
    assert.match(reply.content[0].text, /Do not retry automatically/);
    safe(reply);
  }
});
