// Local test harness only. An isolated Codex home, no model turn or user configuration.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { executable, environment, registration } from "../../packages/agent-bridge/dist/launcher.js";

export async function withCodex(dir, client, profile, extra, run) {
  const cli = executable(environment(process.env));
  const home = join(dir, "home"), cwd = join(dir, "work");
  for (const path of [home, cwd]) mkdirSync(path, { mode: 0o700 });
  const env = {
    HOME: home, CODEX_HOME: home, PATH: environment(process.env).PATH,
    ...client,
  };
  const version = spawnSync(cli, ["--version"], { cwd, env, encoding: "utf8", timeout: 5000 });
  assert.match(version.stdout, /^codex-cli [0-9.]+\s*$/);
  console.log(version.stdout.trim());
  // Only test code remaps port 3001. Do not send requests to an operator's proxy.
  const config = registration(profile, extra).map(arg => {
    const key = arg.split("=", 1)[0], value = arg.slice(key.length + 1);
    if (key.endsWith(".args")) return key + "=" + JSON.stringify([
      "--import", resolve("tests/fixtures/agent-port.mjs"), ...JSON.parse(value),
    ]);
    if (key.endsWith(".env_vars")) return key + '=["MCP_AGENT_KEY_FILE","TEST_PORT"]';
    return arg;
  });
  const child = spawn(cli, [...config, "-c", 'openai_base_url="http://127.0.0.1:1/v1"',
    "app-server", "--stdio"], { env, cwd, stdio: ["pipe", "pipe", "ignore"] });
  const closed = once(child, "close");
  const deadline = setTimeout(() => child.kill("SIGKILL"), 145000);
  child.stdin.on("error", () => child.kill());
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

  try {
    await rpc("initialize", { clientInfo: { name: "firewall_test", version: "1" },
      capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    const { thread } = await rpc("thread/start", { cwd, ephemeral: true, sandbox: "read-only" });
    const target = { threadId: thread.id, server: "firewall_" + profile };
    const call = (tool, args) => rpc("mcpServer/tool/call", { ...target, tool, arguments: args });
    return await run(call);
  } finally {
    clearTimeout(deadline);
    child.stdin.end();
    const kill = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { await closed; } finally { clearTimeout(kill); }
  }
}
