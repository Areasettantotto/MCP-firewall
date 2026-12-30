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

export async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(30);
  }
  assert.fail("Timed out waiting for proxy");
}

export async function start(t, authenticated, profile = "mock", fixture = false) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = String(listener.address().port);
  await new Promise(resolve => listener.close(resolve));
  const url = "http://127.0.0.1:" + port;
  const key = randomUUID(), admin = randomUUID();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-loopback-")));
  const log = join(dir, "calls");
  writeFileSync(log, "");
  const fs = profile === "filesystem";
  const revision = randomUUID();
  const preload = fs ? ["--import", "./tests/fixtures/agent-filesystem.mjs"] :
    fixture ? ["--import", "./tests/fixtures/agent-time.mjs"] : [];
  const proxy = spawn(process.execPath, [...preload, "packages/proxy/dist/index.js"], {
    env: { NODE_ENV: "test", PORT: port, MCP_DOWNSTREAM: profile, TEST_DISPATCH_LOG: log,
      ...(fs ? { MCP_FS_COLLECTION: "demo-v1", MCP_FS_REVISION: revision } : {}),
      ...(authenticated ? { MCP_API_KEY: key, MCP_APPROVAL_KEY: admin } : {}) },
    stdio: ["ignore", "ignore", "pipe"],
  });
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
  const check = (...extra) => {
    const run = spawnSync(process.execPath, [...args, "check", "--profile", profile, ...extra],
      { env, encoding: "utf8", timeout: 6000 });
    assert.ifError(run.error);
    assert.equal(run.stderr, "");
    return JSON.parse(run.stdout);
  };
  const agent = async (...extra) => {
    const client = new Client({ name: "test", version: "1" });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [...args, "stdio", "--profile", profile, ...extra], env,
    }), { timeout: 5000 });
    return client;
  };
  const api = async (path, data, method = data ? "POST" : "GET") => {
    const response = await fetch(url + "/api/" + path, {
      method,
      headers: { authorization: "Bearer " + admin, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return data ? response.status : response.json();
  };
  return { api, agent, check, url, key, admin, env, dir, log, revision };
}
