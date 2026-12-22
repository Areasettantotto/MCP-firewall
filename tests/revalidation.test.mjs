import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as flush } from "node:timers/promises";

Object.assign(process.env, {
  NODE_ENV: "test",
  MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin",
  SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "fixture",
  TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", TELEGRAM_DAILY_SUMMARY_HOUR: "",
});
const { invoke } = await import("../packages/proxy/dist/invoke.js");
const { pending, decide } = await import("../packages/proxy/dist/approvals.js");
const { policyFor } = await import("../packages/proxy/dist/policy.js");
const { downstream } = await import("../packages/proxy/dist/downstream.js");

const rows = (data, count = data.length) =>
  Response.json(data, { headers: { "Content-Range": "0-0/" + count } });

for (const scenario of ["block", "removed", "partial", "malformed", "unavailable", "stale", "same"]) {
  test("Supabase revalidation: " + scenario, { timeout: 5000 }, async (t) => {
    const rule = {
      id: randomUUID(), created_at: "2026-01-01T00:00:00Z", tool_pattern: "write_*",
      action: "ask", enabled: true, max_calls_per_min: 1,
    };
    const name = "write_" + scenario;
    const dispatch = t.mock.method(downstream, "callTool", async () => ({ content: [] }));
    const audit = Promise.withResolvers();
    const older = Promise.withResolvers();
    let reads = 0;
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const table = new URL(input).pathname.split("/").pop();
      if (table === "pending_approvals") return Response.json({ id: pending()[0]?.id ?? rule.id });
      if (table === "audit_logs") {
        audit.resolve(JSON.parse(init.body));
        return new Response(null, { status: 201 });
      }
      assert.equal(table, "policies");
      assert.equal(init.cache, "no-store");
      if (++reads === 1) return rows([rule]);
      if (scenario === "stale" && reads === 2) return older.promise;
      switch (scenario) {
        case "same": return rows([rule]);
        case "partial": return rows([rule], 2);
        case "malformed": return rows([{ ...rule, action: null }]);
        case "removed": return rows([]);
        case "unavailable": return new Response(null, { status: 403 });
        default: return rows([{ ...rule, action: "block" }]);
      }
    });
    // Clear any denial cached by the preceding case using a fresh read.
    await policyFor(name, true);
    reads = 0;
    const result = invoke({ name }, new AbortController().signal);
    await flush();
    const [{ id }] = pending();
    let stale;
    if (scenario === "stale") {
      stale = assert.rejects(policyFor(name), /superata/);
      await flush();
      assert.equal(reads, 2);
    }
    assert(await decide(id, { decision: "approved" }));
    if (scenario === "same") await result;
    else await assert.rejects(result, /Policy modificata|Policy non disponibili/);
    if (stale) {
      older.resolve(rows([{ ...rule, action: "allow" }]));
      await stale;
      assert.equal((await policyFor(name)).action, "block");
    }
    assert.equal(reads, stale ? 3 : 2);
    assert.equal(dispatch.mock.callCount(), scenario === "same" ? 1 : 0);
    const event = await audit.promise;
    assert.equal(event.is_error, scenario !== "same");
    assert.equal(event.decision, scenario === "same" ? "ask" : "block");
  });
}

test("an older final read cannot supersede a newer BLOCK", { timeout: 5000 }, async (t) => {
  const rule = {
    id: randomUUID(), created_at: "2026-01-01T00:00:00Z", tool_pattern: "write_*",
    action: "ask", enabled: true, max_calls_per_min: 1,
  };
  const slow = Promise.withResolvers();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++reads === 1 ? slow.promise : rows([{ ...rule, action: "block" }]),
  );
  const first = assert.rejects(policyFor("write_one", true), /superata/);
  await flush();
  assert.equal((await policyFor("write_one", true)).action, "block");
  slow.resolve(rows([rule]));
  await first;
  assert.equal((await policyFor("write_one")).action, "block");
  assert.equal(reads, 2);
});

// PostgreSQL JSON omits the decimal point for whole seconds and trims trailing zeros.
for (const initial of ["allow", "ask"]) {
  test("POL-01: newer wildcard BLOCK overrides " + initial, { timeout: 5000 }, async (t) => {
    const original = {
      id: randomUUID(), tool_pattern: "fo*", enabled: true, max_calls_per_min: 30,
      action: initial, created_at: "2026-01-01T01:00:00+00:00",
    };
    const block = {
      ...original, id: randomUUID(), tool_pattern: "*oo",
      action: "block", created_at: "2026-01-01T01:00:00.5+00:00",
    };
    const policies = [original];
    const dispatch = t.mock.method(downstream, "callTool", async () => ({ content: [] }));
    const audit = Promise.withResolvers();
    const reads = [];
    let approved;
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const url = new URL(input);
      const table = url.pathname.split("/").pop();
      if (table === "policies") {
        assert.equal(url.searchParams.get("order"), "created_at.desc");
        assert.equal(init.cache, "no-store");
        reads.push(policies.map((p) => p.action));
        return Response.json(policies, {
          headers: { "Content-Range": "0-" + (policies.length - 1) + "/" + policies.length },
        });
      }
      if (table === "pending_approvals") {
        if (init.method === "POST") return new Response(null, { status: 201 });
        approved = JSON.parse(init.body).status;
        return Response.json({ id: url.searchParams.get("id").slice(3) });
      }
      assert.equal(table, "audit_logs");
      audit.resolve(JSON.parse(init.body));
      return new Response(null, { status: 201 });
    });

    // Evict any cached denial from a prior case before starting the invocation.
    await policyFor("foo", true);
    reads.length = 0;
    if (initial === "allow") policies.unshift(block);
    const result = invoke({ name: "foo" }, new AbortController().signal)
      .then(() => null, (error) => error.code);
    if (initial === "ask") {
      await flush();
      const [{ id, tool_name }] = pending();
      assert.equal(tool_name, "foo");
      policies.unshift(block);
      assert(await decide(id, { decision: "approved" }));
      assert.equal(approved, "approved");
    }

    const code = await result;
    const event = await audit.promise;
    assert.deepEqual(reads, initial === "ask" ? [["ask"], ["block", "ask"]] : [["block", "allow"]]);
    assert.deepEqual(
      { code, calls: dispatch.mock.callCount(), decision: event.decision, isError: event.is_error },
      { code: -32002, calls: 0, decision: "block", isError: true },
    );
    assert.match(event.error_message, /bloccata/);
  });
}

test("POL-01: Supabase distinguishes one microsecond from an exact tie", async (t) => {
  const block = {
    id: randomUUID(), tool_pattern: "fo*", enabled: true, max_calls_per_min: 30,
    action: "block", created_at: "2026-01-01T01:00:00.500001+00:00",
  };
  const allow = {
    ...block, id: randomUUID(), tool_pattern: "*oo",
    action: "allow", created_at: "2025-12-31T20:00:00.500002-05:00",
  };
  let policies;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(policies, { headers: { "Content-Range": "0-1/2" } }),
  );
  for (const order of [[block, allow], [allow, block]]) {
    policies = order;
    block.created_at = "2026-01-01T01:00:00.500001+00:00";
    assert.equal((await policyFor("foo", true)).id, allow.id);
    block.created_at = "2026-01-01T01:00:00.500002+00:00";
    assert.equal((await policyFor("foo", true)).id, block.id);
  }
});
