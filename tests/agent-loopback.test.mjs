import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { start, until } from "./fixtures/agent-loopback.mjs";
import { call, connect } from "./client.mjs";

test("keyless mock remains available directly but refuses bridge readiness", { timeout: 15000 }, async t => {
  const { url, check } = await start(t, false);
  assert.equal(check().failure, "authentication");
  const client = await connect(url);
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 2);
});

test("authenticated bridge and direct SSE share policies, state and audit. EOF revokes only its own ASK",
  { timeout: 30000 }, async t => {
    const { api, agent, check, url, key, admin, env } = await start(t, true);
    const read = "verifica_stato_ordine", cancel = "cancella_ordine";
    const policies = await api("policies");
    for (const bad of [admin, "incorrect"]) {
      writeFileSync(env.MCP_AGENT_KEY_FILE, bad);
      assert.equal(check().failure, "authentication");
    }
    writeFileSync(env.MCP_AGENT_KEY_FILE, key);
    assert.deepEqual(check(), { ready: true, profile: "mock", tools: 2 });
    const direct = await connect(url, key);
    t.after(() => direct.close());
    const client = await agent();
    assert.equal((await client.listTools()).tools.length, 2);
    assert.equal((await call(client, read, { ordineId: "ORD-999" })).isError, true);
    assert.deepEqual(await api("policies"), policies);
    assert.deepEqual(await api("audit_logs"), []);
    assert.deepEqual(await api("pending_approvals"), []);
    const initial = (await call(direct, read)).content;
    assert.deepEqual((await call(client, read)).content, initial);

    const queue = () => api("pending_approvals");
    const decide = (row, decision) => api("approvals/" + row.id + "/decide",
      { decision, reason: "private-fixture" });
    const denied = call(client, cancel);
    assert.equal(await decide(await until(async () => (await queue())[0]), "rejected"), 204);
    assert.equal((await denied).content[0].text, "Rejected by operator.");
    assert.deepEqual((await call(client, read)).content, initial);

    const second = await agent();
    const abandoned = assert.rejects(call(second, cancel), /closed/i);
    const stale = await until(async () => (await queue())[0]);
    const approved = call(client, cancel, { ordineId: "ORD-101", motivo: "private-fixture" });
    const live = await until(async () => (await queue()).find(row => row.id !== stale.id));
    await second.close();
    await abandoned;
    await until(async () => (await queue()).length === 1);
    assert.equal(await decide(stale, "approved"), 409);
    assert.equal(await decide(live, "approved"), 204);
    assert.equal((await approved).content[0].text, "ORD-101 cancellato");
    assert.match((await call(direct, read)).content[0].text, /cancellato/);
    const events = await api("audit_logs");
    assert.equal(events.filter(row => row.tool_name === cancel && !row.is_error).length, 1);
    assert.doesNotMatch(JSON.stringify(events), /private-fixture/);
  });

test("Time refuses before dispatch, revokes cancellation and EOF, dispatches one approved request",
  { timeout: 30000 }, async t => {
    const { api, agent, check, log } = await start(t, true, "time", true);
    const convert = "time__convert_time";
    const args = { source_timezone: "UTC", target_timezone: "Asia/Tokyo", time: "12:00" };
    const calls = () => readFileSync(log, "utf8");
    const queue = () => api("pending_approvals");
    const decide = (row, decision) => api("approvals/" + row.id + "/decide", { decision });
    assert.deepEqual(check(), { ready: true, profile: "time", tools: 2 });
    const first = await agent(), second = await agent();
    assert.equal((await call(first, convert, args)).content[0].text, "Blocked by policy.");
    assert.equal(await api("policies", { tool_pattern: convert, action: "ask", enabled: true,
      max_calls_per_min: 30 }), 201);
    const controller = new AbortController();
    const cancelled = assert.rejects(first.callTool({ name: convert, arguments: args }, undefined,
      { signal: controller.signal }));
    const old = await until(async () => (await queue())[0]);
    controller.abort();
    await cancelled;
    await until(async () => (await queue()).length === 0);
    assert.equal(await decide(old, "approved"), 409);

    const closed = assert.rejects(call(second, convert, args), /closed/i);
    const abandoned = await until(async () => (await queue())[0]);
    const live = call(first, convert, args);
    const active = await until(async () => (await queue()).find(row => row.id !== abandoned.id));
    await second.close();
    await closed;
    await until(async () => (await queue()).length === 1);
    assert.equal(await decide(abandoned, "approved"), 409);
    assert.equal(calls(), "");
    assert.equal(await decide(active, "approved"), 204);
    assert.equal((await live).structuredContent.target.timezone, "Asia/Tokyo");
    assert.equal(await decide(active, "approved"), 409);
    assert.equal(calls(), convert + "\n");
    assert.deepEqual(await queue(), []);
  });
