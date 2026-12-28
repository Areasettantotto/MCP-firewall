import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createTimeAdapter } from "../packages/proxy/dist/adapters/time.js";

Object.assign(process.env, {
  NODE_ENV: "test", MCP_DOWNSTREAM: "time", MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin",
  TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", TELEGRAM_DAILY_SUMMARY_HOUR: "",
  SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "",
});
const { downstream } = await import("../packages/proxy/dist/downstream.js");
const { invoke } = await import("../packages/proxy/dist/invoke.js");
const { localRules } = await import("../packages/proxy/dist/policy.js");
const { pending, decide } = await import("../packages/proxy/dist/approvals.js");
const { recent } = await import("../packages/proxy/dist/audit.js");
const signal = new AbortController().signal;
const read = { name: "time__get_current_time", arguments: { timezone: "Europe/Rome" }, _meta: { private: true } };
const convert = { name: "time__convert_time", arguments: {
  source_timezone: "Europe/Rome", target_timezone: "UTC", time: "15:30",
} };
function fixture(t, mode = "") {
  const adapter = createTimeAdapter(1500, new StdioClientTransport({
    command: process.execPath, args: ["tests/fixtures/time-server.mjs", mode],
  }));
  t.after(() => adapter.close());
  return adapter;
}

test("time requires authentication even on loopback", () => {
  const result = spawnSync(process.execPath, ["packages/proxy/dist/index.js"], {
    env: { NODE_ENV: "test", MCP_DOWNSTREAM: "time" }, encoding: "utf8", timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /MCP_APPROVAL_KEY obbligatorie/);
});

test("Time uses local discovery, exact rules, approval revalidation and minimal audit", async (t) => {
  assert.equal(downstream.id, "time");
  const adapter = fixture(t);
  await adapter.connect();
  Object.assign(downstream, adapter);
  const catalog = await downstream.listTools();
  assert.deepEqual(catalog.tools.map(tool => tool.name), [read.name, convert.name]);
  assert.doesNotMatch(JSON.stringify(catalog), /private/);
  const rule = (tool_pattern, action) => ({
    tool_pattern, action, enabled: true, id: crypto.randomUUID(),
    max_calls_per_min: 30, created_at: new Date().toISOString(),
  });
  await assert.rejects(invoke(read, signal), /bloccata/);
  localRules.push(rule("*", "allow"));
  await assert.rejects(invoke(read, signal), /bloccata/);
  const approval = rule(convert.name, "ask");
  localRules.push(rule(read.name, "allow"), approval);
  for (const name of ["get_current_time", "time__get_time_ago", "cancella_ordine"])
    await assert.rejects(invoke({ name }, signal), /catalogo/);
  for (const args of [{ time: "24:00" }, { ordineId: "ORD-101" }, { target_timezone: "../UTC" }])
    await assert.rejects(invoke({ ...convert, arguments: { ...convert.arguments, ...args } }, signal), /non validi/);
  assert.equal(pending().length, 0);
  const result = await invoke(read, signal);
  assert.equal(result.structuredContent.timezone, "Europe/Rome");
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal(recent[0].tool_name, read.name);
  assert.deepEqual(recent[0].arguments_json, {});
  const first = invoke(convert, signal);
  await Promise.resolve();
  approval.enabled = false;
  await decide(pending()[0].id, { decision: "approved" });
  await assert.rejects(first, /Policy modificata/);
  approval.enabled = true;
  const second = invoke(convert, signal);
  await Promise.resolve();
  await decide(pending()[0].id, { decision: "approved" });
  assert.equal((await second).structuredContent.target.timezone, "UTC");
  assert.equal(recent[0].decision, "ask");
  assert.deepEqual(recent[0].arguments_json, {});
});

for (const mode of ["duplicate", "change", "error", "slow"]) {
  test("Time fails closed on " + mode, async (t) => {
    const adapter = fixture(t, mode);
    if (mode === "duplicate") {
      await assert.rejects(adapter.connect(), /Avvio MCP Time fallito/);
    } else {
      await adapter.connect();
      await assert.rejects(adapter.callTool(read, signal), /Chiamata MCP Time fallita$/);
    }
    if (mode === "change" || mode === "duplicate")
      assert.equal(adapter.health().status, "unavailable");
  });
}
