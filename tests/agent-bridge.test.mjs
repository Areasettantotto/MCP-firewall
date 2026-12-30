import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readKey } from "../packages/agent-bridge/dist/credential.js";
import { validateCatalog, project, failure, parseCall } from "../packages/agent-bridge/dist/mock.js";
import { FirewallTransport, frames } from "../packages/agent-bridge/dist/transport.js";
import { createMockAdapter } from "../packages/proxy/dist/adapters/mock.js";
import { call } from "./client.mjs";

const read = "verifica_stato_ordine", cancel = "cancella_ordine";
const entry = "packages/agent-bridge/dist/index.js";
const fixture = ["--import", "./tests/fixtures/agent-proxy.mjs", entry];
const order = { ordineId: "ORD-101" };
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-agent-")));
  const path = join(dir, "client");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path, "synthetic-client\n", { mode: 0o600 });
  return { NODE_ENV: "test", MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin", MCP_AGENT_KEY_FILE: path };
}

test("private key file only, outside checkout with no symlinks or extra lines", t => {
  const path = setup(t).MCP_AGENT_KEY_FILE;
  assert.equal(readKey(path), "synthetic-client");
  symlinkSync(path, path + "-link");
  for (const bad of [undefined, ".env", path + "-link", realpathSync("README.md")])
    assert.throws(() => readKey(bad));
  chmodSync(path, 0o644);
  assert.throws(() => readKey(path));
  chmodSync(path, 0o600);
  for (const data of ["", "key\nadmin", "x".repeat(1025), "key\r\n\n"]) {
    writeFileSync(path, data);
    assert.throws(() => readKey(path));
  }
});

test("check requires an explicit profile, ignores env credentials and prints only a summary", t => {
  const env = setup(t);
  const run = (...args) => spawnSync(process.execPath, [...fixture, "check", ...args],
    { env, encoding: "utf8", timeout: 8000 });
  for (const args of [[], ["--profile", "filesystem"], ["--profile", "mock", "--url", "private-fixture"]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).failure, "configuration");
    assert.doesNotMatch(result.stdout + result.stderr, /private-fixture|synthetic-client/);
  }
  assert.equal(JSON.parse(run("--profile", "time").stdout).failure, "catalog");
  const ok = run("--profile", "mock");
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.deepEqual(JSON.parse(ok.stdout), { ready: true, profile: "mock", tools: 2 });
  writeFileSync(env.MCP_AGENT_KEY_FILE, "wrong");
  assert.equal(JSON.parse(run("--profile", "mock").stdout).failure, "authentication");
});

test("reject drift, partial catalogs, duplicates, incompatible schemas and pagination", async t => {
  const adapter = createMockAdapter();
  t.after(() => adapter.close());
  await adapter.connect();
  const { tools } = await adapter.listTools();
  validateCatalog({ tools });
  const [a, b] = tools;
  for (const bad of [[a], [b, b], [a, b, b], [a, { ...b, name: "foreign" }],
    [a, { ...b, description: "changed" }], [a, { ...b, inputSchema: { type: "object" } }]])
    assert.throws(() => validateCatalog({ tools: bad }));
  assert.throws(() => validateCatalog({ tools, nextCursor: "" }));
});

test("mock projection drops metadata and free text, fails closed on unexpected output", () => {
  const data = { name: cancel, arguments: { ...order, motivo: "private-fixture" } };
  const block = { type: "text", text: "ORD-101 cancellato • private-fixture", _meta: order };
  assert.deepEqual(project(data, { content: [block], _meta: order }),
    { content: [{ type: "text", text: "ORD-101 cancellato" }] });
  for (const content of [[], [block, block], [{ type: "image" }], [{ type: "text", text: "foreign" }]])
    assert.throws(() => project(data, { content }));
  assert.doesNotMatch(JSON.stringify(failure(Error("private-fixture"))), /private-fixture/);
  for (const args of [{}, { ...order, extra: true }, { ordineId: "ORD-103" },
    { ...order, motivo: "a".repeat(501) }, { ...order, motivo: "\ud800" }])
    assert.equal(parseCall({ name: cancel, arguments: args }).success, false);
});

test("strict endpoint and auth checks stop before posting to an unexpected destination", async t => {
  const id = "13a9767e-6b26-49bf-abbf-2ac5d9b737aa";
  const path = "/messages?sessionId=" + id;
  const headers = { "content-type": "text/event-stream", "x-mcp-firewall-auth": "client" };
  let reply, count = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    count++;
    assert.equal(init.redirect, "error");
    assert.equal(url, "http://127.0.0.1:3001/sse");
    return reply;
  });
  const cases = [new Response(null, { status: 302, headers: { location: "/api/policies" } }),
    new Response(null, { headers: { "content-type": "text/event-stream" } }),
    ...["/api/runtime", path + "&x=1", "//localhost" + path, "/../x" + path,
      "/messages?sessionId=123", "http://127.0.0.1:3001" + path].map(value =>
      new Response("event: endpoint\ndata: " + value + "\n\n", { headers }))];
  for (reply of cases) {
    const transport = new FirewallTransport("test");
    await assert.rejects(transport.start());
    await transport.close();
  }
  assert.equal(count, cases.length);
});

test("frame limits apply before parsing and across chunk boundaries", async () => {
  async function* chunks(...parts) { yield* parts; }
  const read = async (...parts) => {
    const output = [];
    for await (const frame of frames(chunks(...parts), "\n")) output.push(frame);
    return output;
  };
  assert.deepEqual(await read(Buffer.from([0xc3]), Buffer.from([0xa9, 10])), ["é"]);
  await assert.rejects(read(Buffer.alloc(65536), Buffer.from("x\n")));
  await assert.rejects(read(Buffer.from([0xff, 10])));
  await assert.rejects(read(Buffer.from("unfinished")));
});

async function session(t, extra = {}) {
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [...fixture, "stdio", "--profile", "mock"], env: { ...setup(t), ...extra }, stderr: "pipe" });
  const client = new Client({ name: "test", version: "1" });
  let diagnostics = "";
  transport.stderr.on("data", chunk => diagnostics += chunk);
  t.after(async () => {
    await client.close();
    assert.doesNotMatch(diagnostics, /private-fixture|synthetic-client|Error:/);
  });
  await client.connect(transport, { timeout: 5000 });
  return client;
}

test("real SDK stdio and SSE framing through invoke to mock, rejected ASK leaves order unchanged",
  { timeout: 12000 }, async t => {
    const client = await session(t);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name), [read, cancel]);
    assert.equal(tools[0].inputSchema.additionalProperties, false);
    assert.match((await call(client, read)).content[0].text, /preparazione/);
    for (const [name, args] of [[read, { ...order, extra: true }], ["unknown", order], [cancel, {}]])
      assert.equal((await call(client, name, args)).isError, true);
    const denied = await call(client, cancel);
    assert.equal(denied.isError, true);
    assert.equal(denied.content[0].text, "Rejected by operator.");
    assert.match((await call(client, read)).content[0].text, /preparazione/);
  });

test("drift before dispatch invalidates the session", { timeout: 10000 }, async t => {
  const client = await session(t, { TEST_DRIFT: "1" });
  await assert.rejects(call(client, read), /closed/i);
  assert.equal(client.transport, undefined);
});

test("SSE cannot race a redirected or unauthenticated POST into a successful result", async t => {
  const path = "/messages?sessionId=13a9767e-6b26-49bf-abbf-2ac5d9b737aa";
  const origin = "http://127.0.0.1:3001";
  let reply, stream, posts = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer test");
    if (url === origin + "/sse") {
      return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        stream.enqueue(Buffer.from("event: endpoint\ndata: " + path + "\n\n"));
      } }), { headers: { "content-type": "text/event-stream", "x-mcp-firewall-auth": "client" } });
    }
    assert.equal(url, origin + path);
    assert.equal(init.method, "POST");
    posts++;
    stream.enqueue(Buffer.from('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n'));
    await new Promise(resolve => setImmediate(resolve));
    return reply;
  });
  const cases = [new Response(null, { status: 307, headers: { location: "/api/runtime" } }),
    new Response(null, { status: 202 }), new Response(null, { status: 401 })];
  const received = [];
  for (reply of cases) {
    const transport = new FirewallTransport("test");
    transport.onmessage = message => received.push(message);
    await transport.start();
    await assert.rejects(transport.send({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
    await transport.close();
  }
  assert.equal(posts, cases.length);
  assert.deepEqual(received, []);
});

test("no calls before initialization and no raw SDK errors or oversized frames on stdout", t => {
  const env = setup(t);
  const input = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call",
    params: { name: cancel, arguments: { ...order, motivo: "private-fixture" } } }) + "\n";
  const result = spawnSync(process.execPath, [...fixture, "stdio", "--profile", "mock"],
    { input: input + "x".repeat(65537) + "\n", env, encoding: "utf8", timeout: 5000 });
  assert.ifError(result.error);
  assert.equal(JSON.parse(result.stdout).error.code, -32600);
  assert.doesNotMatch(result.stdout + result.stderr, /private-fixture|synthetic-client|Error:/);
});
