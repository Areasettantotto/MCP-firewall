import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

Object.assign(process.env, {
  NODE_ENV: "test",
  MCP_API_KEY: "", MCP_APPROVAL_KEY: "",
  TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", TELEGRAM_DAILY_SUMMARY_HOUR: "",
  SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "",
  DASHBOARD_ORIGIN: "http://localhost:3000",
});
const { invoke } = await import("../packages/proxy/dist/invoke.js");
const { pending, decide } = await import("../packages/proxy/dist/approvals.js");
const { localRules, policyFor, take } = await import("../packages/proxy/dist/policy.js");
const { downstream } = await import("../packages/proxy/dist/downstream.js");
const { recent, audit } = await import("../packages/proxy/dist/audit.js");

const rule = (tool_pattern) => ({
  tool_pattern, action: "ask", id: randomUUID(), enabled: true,
  max_calls_per_min: 2, created_at: "2026-01-01T00:00:00Z",
});

async function start(t) {
  const name = "tool_" + randomUUID();
  const original = rule(name);
  localRules.push(original);
  const controller = new AbortController();
  const params = { name, arguments: { ordineId: "ORD-102", motivo: "Test" } };
  const dispatch = t.mock.method(downstream, "callTool", async () => ({ content: [] }));
  const result = invoke(params, controller.signal);
  await Promise.resolve();
  const [row] = pending();
  assert.equal(row.tool_name, name);
  assert.deepEqual(row.arguments_json, params.arguments);
  return { id: row.id, result, original, controller, dispatch, params };
}

test("single approval preserves arguments and consumes one rate slot", async (t) => {
  const { id, result, dispatch, params } = await start(t);
  const approve = () => decide(id, { decision: "approved" });
  assert.deepEqual(await Promise.all([approve(), approve()]), [true, false]);
  await result;
  assert.equal(await approve(), false);
  assert.equal(dispatch.mock.callCount(), 1);
  assert.deepEqual(dispatch.mock.calls[0].arguments[0], params);
  assert(take(params.name, 2));
  assert(!take(params.name, 2));
  assert.equal(recent[0].is_error, false);
});

for (const [label, change] of Object.entries({
  block: { action: "block" },
  allow: { action: "allow" },
  disabled: { enabled: false },
  replaced: { id: randomUUID() },
  limit: { max_calls_per_min: 1 },
  wildcard: { tool_pattern: "tool_*" },
  removed: null,
})) {
  test("invalidates ASK after rule change: " + label, async (t) => {
    const { id, result, original, dispatch } = await start(t);
    if (change) Object.assign(original, change);
    else localRules.splice(localRules.indexOf(original), 1);
    assert(await decide(id, { decision: "approved" }));
    await assert.rejects(result, /Policy modificata/);
    assert.equal(dispatch.mock.callCount(), 0);
    assert.equal(recent[0].decision, "block");
    assert.equal(recent[0].is_error, true);
  });
}

test("cancellation claims the request and prevents dispatch", async (t) => {
  const { id, result, controller, dispatch } = await start(t);
  controller.abort();
  assert.equal(await decide(id, { decision: "approved" }), false);
  await assert.rejects(result, /interrotta/);
  assert.equal(dispatch.mock.callCount(), 0);
  assert.equal(recent[0].is_error, true);
});

test("timeout prevents dispatch and is audited", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { id, result, dispatch } = await start(t);
  t.mock.timers.tick(90000);
  await assert.rejects(result, /scaduto/);
  assert.equal(await decide(id, { decision: "approved" }), false);
  assert.equal(dispatch.mock.callCount(), 0);
  assert.equal(recent[0].decision, "timeout");
});

test("approval is distinct from downstream success", async (t) => {
  const { id, result, dispatch } = await start(t);
  dispatch.mock.mockImplementation(async () => ({
    isError: true, content: [{ type: "text", text: "Ordine inesistente" }],
  }));
  assert(await decide(id, { decision: "approved" }));
  assert.equal((await result).isError, true);
  assert.equal(recent[0].decision, "ask");
  assert.equal(recent[0].is_error, true);
  assert.equal(recent[0].error_message, "Ordine inesistente");
});

test("exact, literal length, recency and default deny", async (t) => {
  const dispatch = t.mock.method(downstream, "callTool");
  const rules = ["foo", "fo*", "*oo", "f*"].map(rule);
  rules[2].created_at = "2026-02-01T00:00:00Z";
  rules[3].created_at = "2026-03-01T00:00:00Z";
  localRules.push(...rules);
  for (const index of [0, 2, 1, 3]) {
    assert.equal((await policyFor("foo")).id, rules[index].id);
    rules[index].enabled = false;
  }
  const signal = new AbortController().signal;
  await assert.rejects(invoke({ name: "foo" }, signal), /bloccata/);
  await assert.rejects(invoke({ name: "unknown" }, signal), /bloccata/);
  localRules.length = 0;
  for (const name of ["verifica_stato_ordine", "cancella_ordine"])
    await assert.rejects(invoke({ name }, signal), /bloccata/);
  assert.equal(dispatch.mock.callCount(), 0);
});

test("POL-01: local precedence is independent of row order", async (t) => {
  const saved = localRules.slice();
  t.after(() => localRules.splice(0, localRules.length, ...saved));
  const allow = {
    ...rule("fo*"), id: "00000000-0000-4000-8000-000000000001",
    created_at: "2026-01-01T01:00:00+00:00", action: "allow",
  };
  const block = {
    ...rule("*oo"), id: "00000000-0000-4000-8000-000000000002",
    created_at: "2026-01-01T01:00:00.5+00:00", action: "block",
  };
  const ask = { ...rule("f*o"), created_at: "2026-01-01T02:00:00.500000+01:00" };
  const tied = { ...allow, created_at: "2025-12-31T20:00:00.500-05:00" };
  const micro = { ...allow, created_at: "2026-01-01T01:00:00.500001Z" };
  const exact = { ...allow, tool_pattern: "foo" };
  const later = { ...block, created_at: "2026-01-01T01:00:00.500002Z" };

  for (const [label, winner, ...others] of [
    ["fractional second", block, allow],
    ["microsecond newer ALLOW", micro, block],
    ["microsecond newer BLOCK", later, micro],
    ["UTC offset", allow, { ...block, created_at: "2026-01-01T02:00:00.999999+02:00" }],
    ["BLOCK before ASK and ALLOW", block, ask, tied],
    ["ASK before ALLOW", ask, tied],
    ["same instant and action, lower ID", tied, { ...block, action: "allow" }],
    ["disabled", allow, { ...block, enabled: false }],
    ["unrelated", allow, { ...block, tool_pattern: "ba*" }],
    ["case-sensitive", allow, { ...block, tool_pattern: "FO*" }],
    ["exact name", exact, later],
    ["longer literal", allow, { ...later, tool_pattern: "f*" }],
  ]) {
    const candidates = [winner, ...others];
    for (const order of [candidates, candidates.slice().reverse()]) {
      localRules.splice(0, localRules.length, ...order);
      assert.equal((await policyFor("foo")).id, winner.id, label);
    }
  }
});

test("local audit discards unknown names, free text, nested arguments and arbitrary errors", () => {
  audit({
    tool_name: "sentinel-name",
    arguments_json: { ordineId: "sentinel-id", note: { nested: "sentinel-text" } },
    decision: "ask", latency_ms: 2, is_error: true,
    error_message: "MCP error -32004: sentinel-error",
  });
  assert.equal(recent[0].tool_name, "altro");
  assert.deepEqual(recent[0].arguments_json, {});
  assert.equal(recent[0].error_message, "Errore del tool");
  assert.doesNotMatch(JSON.stringify(recent[0]), /sentinel/);
});
