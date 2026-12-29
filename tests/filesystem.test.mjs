import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { fixtures, prepare } from "../scripts/rc41/contract.mjs";

const revision = randomUUID();
const env = { NODE_ENV: "test", MCP_DOWNSTREAM: "filesystem", MCP_FS_COLLECTION: "demo-v1",
  MCP_FS_REVISION: revision, MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin",
  SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "",
  TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", TELEGRAM_DAILY_SUMMARY_HOUR: "",
  DASHBOARD_ORIGIN: "http://localhost:3000", MCP_DOWNSTREAM_TIMEOUT_MS: "10000" };
Object.assign(process.env, env);
const { createFilesystemAdapter } = await import("../packages/proxy/dist/adapters/filesystem.js");
const { downstream } = await import("../packages/proxy/dist/downstream.js");
const { invoke } = await import("../packages/proxy/dist/invoke.js");
const { localRules } = await import("../packages/proxy/dist/policy.js");
const { choice, decide, pending } = await import("../packages/proxy/dist/approvals.js");
const { recent } = await import("../packages/proxy/dist/audit.js");
const list = "filesystem__list_directory", read = "filesystem__read_text_file";
const signal = new AbortController().signal;
const files = prepare(fixtures);
const request = () => ({ name: read, arguments: { file_id: "guida.md" } });
const rule = (tool_pattern, action) => ({ id: randomUUID(), tool_pattern, action, enabled: true,
  max_calls_per_min: 100, created_at: new Date().toISOString() });
const tools = ["read_text_file", "list_directory", "read_multiple_files"].map(name =>
  ({ name, inputSchema: { type: "object" }, description: "private" }));

function peer(handler) {
  const server = new Server({ name: "test", version: "1" }, { capabilities: { tools: { listChanged: true } } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const text = await handler(params);
    return { content: [{ type: "text", text }], structuredContent: { content: text } };
  });
  return server;
}
const listing = files.map(f => "[FILE] " + f.name).join("\n");
async function setup(t, respond, timeout = 1000) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const calls = [];
  const server = peer(params => {
    calls.push(params);
    if (respond) return respond(params);
    return params.name === "list_directory" ? listing : fixtures[0][1];
  });
  await server.connect(serverSide);
  const adapter = createFilesystemAdapter(timeout, clientSide);
  Object.assign(downstream, adapter);
  t.after(() => adapter.close());
  await adapter.connect();
  const grant = rule(read, "ask");
  localRules.splice(0, localRules.length, rule(list, "allow"), grant);
  return { calls, server, grant };
}

test("filesystem requires distinct keys and a fixed collection", () => {
  for (const patch of [{ MCP_API_KEY: "", MCP_APPROVAL_KEY: "" }, { MCP_API_KEY: "admin" },
    { MCP_FS_COLLECTION: "unpublished" }, { MCP_FS_REVISION: "" }]) {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e",
      'await import("./packages/proxy/dist/downstream.js")'], { env: { ...env, ...patch }, timeout: 5000 });
    assert.equal(run.status, 1);
  }
});

test("inherited pipe carries MCP without Docker access in the adapter", { timeout: 5000 }, async t => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { downstream } from "./packages/proxy/dist/downstream.js";
    import { invoke } from "./packages/proxy/dist/invoke.js";
    import { localRules } from "./packages/proxy/dist/policy.js";
    localRules.push(${JSON.stringify(rule(list, "allow"))});
    await downstream.connect();
    const result = await invoke({name: "${list}"}, new AbortController().signal);
    if (JSON.parse(result.content[0].text).length !== 4) throw Error();
    await downstream.close();
  `], { env: { ...env, MCP_FS_CHANNEL: "stdio" }, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => child.kill());
  const exit = once(child, "exit");
  const server = peer(() => listing);
  await server.connect(new StdioServerTransport(child.stdout, child.stdin));
  assert.equal((await exit)[0], 0);
});

test("only two local tools, exact grants, no paths or metadata forwarded", async t => {
  const { calls, grant } = await setup(t);
  const catalog = await downstream.listTools();
  assert.deepEqual(catalog.tools.map(tool => tool.name), [list, read]);
  assert.doesNotMatch(JSON.stringify(catalog), /private|\/data/);
  localRules.splice(0);
  await assert.rejects(invoke(request(), signal), /bloccata/);
  localRules.push(rule("*", "allow"), rule("filesystem__*", "ask"));
  await assert.rejects(invoke({ name: list }, signal), /bloccata/);
  grant.action = "allow";
  localRules.push(grant);
  await assert.rejects(invoke(request(), signal), /bloccata/);
  for (const params of [{ name: "read_text_file" }, { name: "filesystem__write_file" },
    { name: list, arguments: { path: "private" } }, { name: read, arguments: { file_id: "../guida.md" } },
    { name: read, arguments: { ordineId: "ORD-101", file_id: "guida.md" } }])
    await assert.rejects(invoke(params, signal), /non valida/);
  assert.deepEqual(recent[0].arguments_json, {});
  grant.action = "ask";
  await assert.rejects(invoke({ name: read, arguments: { file_id: "unknown.md" } }, signal), /non valida/);
  assert.equal(calls.length + pending().length, 0);
  localRules.push(rule(list, "allow"));
  const result = await invoke({ name: list, _meta: { private: true } }, signal);
  assert.deepEqual(calls, [{ name: "list_directory", arguments: { path: "/data" } }]);
  assert.doesNotMatch(JSON.stringify(result), /sha256|doc-0|\/data/);
  assert.equal(JSON.parse(result.content[0].text).length, 4);
});

test("approval binds immutable alias, exposes only public metadata and runs once", async t => {
  const { calls } = await setup(t);
  const params = request();
  const result = invoke(params, signal);
  params.arguments.file_id = "vuoto.txt";
  await tick();
  const [row] = pending();
  assert.deepEqual(row.arguments_json, { collection: "demo-v1", file_id: "guida.md", bytes: 49, revision });
  assert.equal(await decide(row.id, { decision: "approved" }, "Telegram"), false);
  assert.equal(calls.length, 0);
  assert.ok(await decide(row.id, { decision: "approved" }));
  assert.equal(await decide(row.id, { decision: "approved" }), false);
  assert.equal((await result).content[0].text, fixtures[0][1]);
  assert.deepEqual(calls, [{ name: "read_text_file", arguments: { path: "/data/doc-0.txt" } }]);
  assert.equal(recent[0].tool_name, read);
  assert.doesNotMatch(JSON.stringify(recent[0]), /guida|doc-0|caffè/);
});

for (const scenario of ["rejected", "revoked", "disconnect", "catalog", "abort"]) {
  test("no dispatch after " + scenario, async t => {
    const { server, calls, grant } = await setup(t);
    const ctrl = new AbortController();
    const rejected = assert.rejects(invoke(request(), ctrl.signal), e => !e.message.includes("private"));
    await tick();
    const [row] = pending();
    if (scenario === "disconnect") await server.close();
    if (scenario === "catalog") await server.sendToolListChanged();
    if (scenario === "abort") ctrl.abort();
    if (scenario === "rejected") await decide(row.id, { decision: "rejected", reason: "private" });
    if (scenario === "revoked") {
      grant.action = "allow";
      await decide(row.id, { decision: "approved" });
    }
    await rejected;
    assert.equal(calls.length + pending().length, 0);
    if (["disconnect", "catalog"].includes(scenario)) assert.equal(downstream.health().status, "unavailable");
  });
}

test("bad digest invalidates the session and no text escapes", async t => {
  await setup(t, () => "private");
  const rejected = assert.rejects(invoke(request(), signal), /Filesystem fallita$/);
  await tick();
  await decide(pending()[0].id, { decision: "approved" });
  await rejected;
  assert.equal(downstream.health().status, "unavailable");
  assert.doesNotMatch(JSON.stringify(recent[0]), /private/);
});

test("bounded approvals and cancellation", async t => {
  const { calls } = await setup(t);
  const ctrl = new AbortController();
  const rejected = Array.from({ length: 5 }, () => assert.rejects(invoke(request(), ctrl.signal)));
  await tick();
  assert.equal(pending().length, 5);
  await assert.rejects(invoke(request(), signal), /Limite/);
  ctrl.abort();
  await Promise.all(rejected);
  assert.equal(calls.length + pending().length, 0);
});

test("bounded dispatch and timeout", async t => {
  const { calls } = await setup(t, () => new Promise(() => {}), 100);
  const checks = [1, 2].map(() => assert.rejects(invoke({ name: list }, signal)));
  await tick();
  await assert.rejects(invoke({ name: list }, signal), /occupato/);
  await Promise.all(checks);
  assert.equal(calls.length, 2);
  assert.equal(downstream.health().status, "unavailable");
});

test("custom publication blocks demo ALLOW and binds both approvals to the new snapshot", async t => {
  const { installSnapshot, readBootstrap } = await import("../packages/proxy/dist/adapters/publication.js");
  const { Readable } = await import("node:stream");
  const { digest } = await import("../scripts/rc41/contract.mjs");
  const collection = "lab-custom";
  const text = "synthetic-only";
  const documents = [{ file_id:"guida.md", bytes:Buffer.byteLength(text), sha256:digest(text) }];
  const manifest = { schema:1, collection, documents };
  const header = { MCP_API_KEY:"client", MCP_APPROVAL_KEY:"admin", MCP_FS_REVISION:revision,
    publication:{ mode:"snapshot", collection, fingerprint:digest(JSON.stringify(manifest)) } };
  const frame = JSON.stringify(header)+"\n"+JSON.stringify({...manifest,revision})+"\n";
  const { snapshot } = await readBootstrap(Readable.from([Buffer.from(frame)]));
  installSnapshot(snapshot);
  process.env.MCP_FS_COLLECTION = collection;
  const { calls } = await setup(t, params => params.name === "list_directory" ? "[FILE] doc-0.txt" : text);
  await assert.rejects(invoke({name:list},signal),/bloccata/);
  assert.equal(calls.length,0);
  localRules[0].action = "ask";
  for (const params of [{name:list},request()]) {
    const before = calls.length;
    const result = invoke(params,signal);
    await tick();
    const [row] = pending();
    assert.equal(row.arguments_json.collection,collection);
    assert.equal(row.arguments_json.revision,revision);
    assert.doesNotMatch(JSON.stringify(row),/synthetic-only|doc-0|sha256/);
    assert.equal(calls.length,before);
    const { tsImport } = await import("tsx/esm/api");
    const { reviewFor, parseRuntime } = await tsImport("../apps/dashboard/src/lib/publication.ts", import.meta.url);
    const runtime = parseRuntime({adapter:downstream.id,ready:true,publication:downstream.publication()});
    const review = reviewFor(row,runtime);
    assert.deepEqual(review,{tool_name:row.tool_name,...row.arguments_json});
    const approved = choice.parse({decision:"approved",review});
    assert.equal(choice.safeParse({...approved,review:{...review,path:"private"}}).success,false);
    assert.equal(await decide(row.id,{decision:"approved"}),false);
    assert.equal(await decide(row.id,approved,"Telegram"),false);
    for (const change of [{revision:randomUUID()},{collection:"lab-other"},
        ...(params.name === read ? [{bytes:0},{file_id:"other.txt"}] : [])]) {
      assert.equal(await decide(row.id,{...approved,review:{...review,...change}}),false);
    }
    assert.equal(pending()[0].id,row.id);
    assert.equal(calls.length,before);
    assert.ok(await decide(row.id,approved));
    assert.equal(await decide(row.id,approved),false);
    const reply = (await result).content[0].text;
    if (params.name === read) assert.equal(reply,text);
    else assert.deepEqual(JSON.parse(reply),[{ file_id:"guida.md",bytes:documents[0].bytes }]);
    assert.deepEqual(recent[0].arguments_json,{});
  }
  assert.deepEqual(downstream.publication(), {collection,revision,count:1});
  const revoked = assert.rejects(invoke({name:list},signal),/Policy modificata/);
  await tick();
  const [row] = pending();
  localRules[0].action = "allow";
  assert.ok(await decide(row.id,{decision:"approved",review:{tool_name:list,...row.arguments_json}}));
  await revoked;
  const interrupted = assert.rejects(invoke(request(),signal));
  await tick();
  const [stale] = pending();
  const prepared = downstream.prepare(request(),signal,"ask");
  await downstream.close();
  await interrupted;
  assert.equal(pending().length,0);
  assert.equal(await decide(stale.id,{decision:"approved",review:{tool_name:read,...stale.arguments_json}}),false);
  await assert.rejects(prepared.dispatch());
  await assert.rejects(downstream.connect());
  assert.equal(calls.length,2);
});
