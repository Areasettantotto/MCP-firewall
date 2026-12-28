// Requires the pinned Python server. CI runs this separately from offline tests.
import test from "node:test";
import assert from "node:assert/strict";
import { createAdapter } from "../packages/proxy/dist/adapters/registry.js";

test("official MCP Time server over stdio", { timeout: 45000 }, async (t) => {
  const adapter = createAdapter("time");
  t.after(() => adapter.close());
  await adapter.connect();
  const signal = new AbortController().signal;
  assert.equal((await adapter.listTools()).tools.length, 2);
  const now = await adapter.callTool({
    name: "time__get_current_time", arguments: { timezone: "Europe/Rome" },
  }, signal);
  assert.equal(now.structuredContent.timezone, "Europe/Rome");
  const conversion = await adapter.callTool({
    name: "time__convert_time",
    arguments: { source_timezone: "UTC", time: "12:00", target_timezone: "Asia/Tokyo" },
  }, signal);
  assert.match(conversion.structuredContent.target.datetime, /T21:00/);
});

test("official Time via firewall: deny, allow, approve and audit", { timeout: 60000 }, async (t) => {
  Object.assign(process.env, {
    NODE_ENV: "test", MCP_DOWNSTREAM: "time", MCP_API_KEY: "local-client",
    MCP_APPROVAL_KEY: "local-admin", MCP_DOWNSTREAM_TIMEOUT_MS: "10000",
    SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "",
    TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", TELEGRAM_DAILY_SUMMARY_HOUR: "",
    DASHBOARD_ORIGIN: "http://localhost:3000",
  });
  const { downstream } = await import("../packages/proxy/dist/downstream.js");
  const { invoke } = await import("../packages/proxy/dist/invoke.js");
  const { localRules } = await import("../packages/proxy/dist/policy.js");
  const { decide, pending } = await import("../packages/proxy/dist/approvals.js");
  const { recent } = await import("../packages/proxy/dist/audit.js");
  t.after(() => downstream.close());
  await downstream.connect();
  const signal = AbortSignal.timeout(45000);
  const read = { name: "time__get_current_time", arguments: { timezone: "Europe/Rome" } };
  const convert = { name: "time__convert_time", arguments: {
    source_timezone: "UTC", time: "12:00", target_timezone: "Asia/Tokyo",
  } };
  assert.deepEqual((await downstream.listTools()).tools.map(tool => tool.name), [read.name, convert.name]);
  await assert.rejects(invoke(read, signal), /bloccata/);
  assert.equal(recent[0].decision, "block");
  for (const [tool, action] of [[read, "allow"], [convert, "ask"]]) {
    localRules.push({ tool_pattern: tool.name, action, id: crypto.randomUUID(),
      enabled: true, max_calls_per_min: 5, created_at: new Date().toISOString() });
  }
  const now = await invoke(read, signal);
  assert.equal(now.structuredContent.timezone, "Europe/Rome");
  assert.ok(Math.abs(Date.parse(now.structuredContent.datetime) - Date.now()) < 60000);
  assert.equal(recent[0].decision, "allow");
  const result = invoke(convert, signal);
  await Promise.resolve();
  const [approval] = pending();
  assert.equal(approval.tool_name, convert.name);
  assert.ok(await decide(approval.id, { decision: "approved" }));
  assert.match((await result).structuredContent.target.datetime, /T21:00/);
  assert.equal(recent[0].decision, "ask");
  assert.deepEqual(recent[0].arguments_json, {});
  assert.equal(pending().length, 0);
});
