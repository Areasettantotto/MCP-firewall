// Opt-in integration test. Isolated Codex home, real loopback proxy and
// pinned Python Time. No user login, model turn or persistent policy edits.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { executable, environment, registration } from "../packages/agent-bridge/dist/launcher.js";
import { start, until } from "./fixtures/agent-loopback.mjs";

test("Codex CLI and MCP Time through the authenticated proxy", { timeout: 155000 }, async t => {
  const cli = executable(environment(process.env));
  const { dir, api, env: client, check } = await start(t, true, "time");
  assert.equal(check().ready, true);
  const home = join(dir, "home"), cwd = join(dir, "work");
  for (const path of [home, cwd]) mkdirSync(path, { mode: 0o700 });
  const env = {
    HOME: home, CODEX_HOME: home, PATH: environment(process.env).PATH,
    ...client,
  };
  const version = spawnSync(cli, ["--version"], { cwd, env, encoding: "utf8", timeout: 5000 });
  assert.match(version.stdout, /^codex-cli [0-9.]+\s*$/);
  t.diagnostic(version.stdout.trim());
  // Only test code remaps port 3001. Do not send requests to an operator's proxy.
  const config = registration("time").map(arg => {
    const [key, value] = arg.split("=", 2);
    if (key.endsWith(".args")) return key + "=" + JSON.stringify([
      "--import", resolve("tests/fixtures/agent-port.mjs"), ...JSON.parse(value),
    ]);
    if (key.endsWith(".env_vars")) return key + '=["MCP_AGENT_KEY_FILE","TEST_PORT"]';
    return arg;
  });
  const child = spawn(cli, [...config, "-c", 'openai_base_url="http://127.0.0.1:1/v1"',
    "app-server", "--stdio"], { env, cwd, stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => child.kill());
  let index = 0;
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = msg => child.stdin.write(JSON.stringify(msg) + "\n");
  async function rpc(method, params) {
    const id = ++index;
    send({ id, method, params });
    while (true) {
      const { done, value } = await lines.next();
      if (done) throw Error("Codex connection closed");
      const reply = JSON.parse(value);
      if (reply.id !== id) continue;
      if (reply.error) throw Error("Codex request failed: " + method);
      return reply.result;
    }
  }

  await rpc("initialize", { clientInfo: { name: "firewall_test", version: "1" },
    capabilities: { experimentalApi: true } });
  send({ method: "initialized" });
  const { thread } = await rpc("thread/start", { cwd, ephemeral: true, sandbox: "read-only" });
  const target = { threadId: thread.id, server: "firewall_time" };
  const call = (tool, args) => rpc("mcpServer/tool/call", { ...target, tool, arguments: args });
  const read = "time__get_current_time", convert = "time__convert_time";
  const conversion = () => call(convert, { source_timezone: "UTC", target_timezone: "Asia/Tokyo", time: "12:00" });
  assert.deepEqual(await api("audit_logs"), []);
  assert.equal((await conversion()).content[0].text, "Blocked by policy.");
  for (const [tool_pattern, action] of [[read, "allow"], [convert, "ask"]])
    assert.equal(await api("policies", { tool_pattern, action, enabled: true, max_calls_per_min: 30 }), 201);
  const rome = (await call(read, { timezone: "Europe/Rome" })).structuredContent;
  assert.equal(rome.timezone, "Europe/Rome");
  assert.ok(Math.abs(Date.parse(rome.datetime) - Date.now()) < 60000);
  for (const decision of ["approved", "rejected", "timeout"]) {
    const result = conversion();
    const row = await until(async () => (await api("pending_approvals"))[0]);
    assert.equal(row.tool_name, convert);
    const route = "approvals/" + row.id + "/decide";
    if (decision !== "timeout") assert.equal(await api(route, { decision, reason: "private-fixture" }), 204);
    const reply = await result;
    if (decision === "approved") assert.match(reply.structuredContent.target.datetime, /T21:00/);
    else assert.equal(reply.content[0].text, decision === "rejected" ? "Rejected by operator." : "Approval expired.");
    assert.equal(await api(route, { decision: "approved" }), 409);
    assert.deepEqual(await api("pending_approvals"), []);
  }
  const events = await api("audit_logs");
  assert.equal(events.length, 5);
  assert.equal(events.filter(row => row.tool_name === convert && !row.is_error).length, 1);
  assert.ok(events.some(row => row.decision === "timeout" && row.latency_ms >= 89000));
  assert.doesNotMatch(JSON.stringify(events), /private-fixture/);
  child.stdin.end();
});
