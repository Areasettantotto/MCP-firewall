import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { call, connect } from "./client.mjs";

async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(30);
  }
  assert.fail("Timed out waiting for proxy");
}

async function start(t, authenticated) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = String(listener.address().port);
  await new Promise(resolve => listener.close(resolve));
  const url = "http://127.0.0.1:" + port;
  const key = randomUUID(), admin = randomUUID();
  const proxy = spawn(process.execPath, ["packages/proxy/dist/index.js"], {
    env: { NODE_ENV: "test", PORT: port,
      ...(authenticated ? { MCP_API_KEY: key, MCP_APPROVAL_KEY: admin } : {}) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-loopback-")));
  t.after(() => {
    proxy.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  let ready = false;
  proxy.stderr.on("data", chunk => { if (chunk.toString().includes("Proxy MCP pronto")) ready = true; });
  await until(() => ready);
  const env = { TEST_PORT: port, MCP_AGENT_KEY_FILE: join(dir, "client") };
  writeFileSync(env.MCP_AGENT_KEY_FILE, key, { mode: 0o600 });
  const args = ["--import", "./tests/fixtures/agent-port.mjs", "packages/agent-bridge/dist/index.js"];
  const check = () => {
    const run = spawnSync(process.execPath, [...args, "check", "--profile", "mock"],
      { env, encoding: "utf8", timeout: 6000 });
    assert.ifError(run.error);
    assert.equal(run.stderr, "");
    return JSON.parse(run.stdout);
  };
  const agent = async () => {
    const client = new Client({ name: "test", version: "1" });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [...args, "stdio", "--profile", "mock"], env,
    }), { timeout: 5000 });
    return client;
  };
  const api = async (path, data) => {
    const response = await fetch(url + "/api/" + path, {
      method: data ? "POST" : "GET",
      headers: { authorization: "Bearer " + admin, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return data ? response.status : response.json();
  };
  return { api, agent, check, url, key, admin, env };
}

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
