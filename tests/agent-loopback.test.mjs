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

test("Filesystem sessions bind the selected publication, isolate clients and revalidate before dispatch",
  { timeout: 30000 }, async t => {
    const { api, agent, check, revision } = await start(t, true, "filesystem");
    const list = "filesystem__list_directory", read = "filesystem__read_text_file";
    const queue = () => api("pending_approvals");
    const pending = id => until(async () => (await queue()).find(row => row.arguments_json.file_id === id));
    const decide = (row, decision) => api("approvals/" + row.id + "/decide", { decision });
    assert.equal(check("--collection", "lab-orders", "--revision", revision,
      "--allow-read", "guida.md").failure, "snapshot");
    assert.equal(check("--revision", crypto.randomUUID()).failure, "snapshot");
    assert.equal(check("--revision", revision).ready, true);
    assert.deepEqual(await api("audit_logs"), []);
    const first = await agent(), second = await agent("--allow-read", "vuoto.txt");
    const readFile = (client, file_id) => call(client, read, { file_id });
    assert.equal((await readFile(first, "vuoto.txt")).isError, true);
    assert.equal((await readFile(second, "guida.md")).isError, true);
    assert.deepEqual(await api("audit_logs"), []);
    assert.equal(JSON.parse((await call(second, list, {})).content[0].text).length, 4);
    const abandoned = assert.rejects(readFile(first, "guida.md"), /closed/i);
    const old = await pending("guida.md");
    const empty = readFile(second, "vuoto.txt");
    const other = await pending("vuoto.txt");
    await first.close();
    await abandoned;
    await until(async () => (await queue()).length === 1);
    assert.equal(await decide(old, "approved"), 409);
    assert.equal(await decide(other, "approved"), 204);
    assert.equal((await empty).content[0].text, "");
    const revoked = readFile(second, "vuoto.txt");
    const row = await pending("vuoto.txt");
    const policy = (await api("policies")).find(rule => rule.tool_pattern === read);
    assert.equal(await api("policies/" + policy.id, { action: "block" }, "PATCH"), 200);
    assert.equal(await decide(row, "approved"), 204);
    assert.equal((await revoked).content[0].text, "Blocked by policy.");
    assert.deepEqual(await queue(), []);
  });
