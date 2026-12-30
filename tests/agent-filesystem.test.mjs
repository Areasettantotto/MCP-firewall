import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { registration } from "../packages/agent-bridge/dist/launcher.js";
import { select } from "../packages/agent-bridge/dist/profiles.js";
import { FirewallTransport } from "../packages/agent-bridge/dist/transport.js";
import { list, read, matchesSnapshot, snapshotHeader } from "@firewall/proxy/filesystem-public";

const revision = randomUUID();
const lab = ["--collection", "lab-orders", "--revision", revision];
const allow = id => ["--allow-read", id];
const demo = select("filesystem");
const request = file_id => ({ name: read, arguments: { file_id } });
const response = text => ({ content: [{ type: "text", text }] });
const entries = [{ file_id: "guida.md", bytes: 42 }, { file_id: "vuoto.txt", bytes: 0 }];

test("Filesystem defaults and registration require explicit synthetic alias selection for labs", () => {
  for (const id of ["guida.md", "righe.txt"]) assert.ok(demo.prepare(request(id)));
  for (const id of ["vuoto.txt", "limite.txt", "../guida.md", "/data/doc-0.txt", "x", "GUIda.md"])
    assert.equal(demo.prepare(request(id)), undefined);
  const extra = [...lab, ...allow("guida.md")];
  const custom = select("filesystem", extra);
  assert.equal(custom.snapshot, "lab-orders@" + revision);
  assert.ok(custom.prepare(request("guida.md")));
  assert.equal(custom.prepare(request("righe.txt")), undefined);
  const options = registration("filesystem", extra);
  const args = options.find(arg => arg.startsWith("mcp_servers.firewall_filesystem.args="));
  assert.deepEqual(JSON.parse(args.slice(args.indexOf("=") + 1)).slice(1), ["stdio", "--profile", "filesystem", ...extra]);
  for (const bad of [lab, ["--collection", "lab-orders", ...allow("guida.md")], [...lab, ...allow("../a.md")],
    [...extra, ...allow("guida.md")], [...extra, "--revision", randomUUID()], [...extra, "--collection", "demo-v1"],
    ["--revision", "invalid"], ["--collection", "host"], ["--path", "/data"], ["--allow-read"], allow("private.txt"),
    [...lab, ...Array.from({ length: 101 }, (_, i) => allow(i + ".md")).flat()]])
    assert.throws(() => registration("filesystem", bad));
  for (const profile of ["mock", "time"]) assert.throws(() => registration(profile, extra));
});

test("Filesystem only accepts its pinned catalog, no caller-selected path or revision", () => {
  const [a, b] = structuredClone(demo.catalog.tools);
  demo.validate({ tools: [b, a] });
  for (const tools of [[a, a], [b], [a, b, b], [a, { ...b, description: "private" }],
    [a, { ...b, inputSchema: { type: "object" } }]]) assert.throws(() => demo.validate({ tools }));
  assert.throws(() => demo.validate({ tools: [a, b], nextCursor: "" }));
  for (const params of [{ name: list, arguments: { path: "private" } }, { name: "read_text_file" },
    { name: read, arguments: { file_id: "guida.md", revision } }, { name: read, arguments: {} }])
    assert.equal(demo.prepare(params), undefined);
  assert.deepEqual(demo.prepare({ ...request("guida.md"), _meta: { private: true } }).params, request("guida.md"));
});

test("authorized listing preserves non-readable aliases and only valid sizes", () => {
  const { project } = select("filesystem", [...lab, ...allow("guida.md")]).prepare({ name: list });
  const result = response(JSON.stringify(entries));
  assert.deepEqual(project(result), result);
  for (const rows of [[], [entries[0], entries[0]], [{ ...entries[0], path: "private" }],
    [{ file_id: "../a.md", bytes: 1 }], [{ file_id: "a.txt", bytes: 65537 }],
    Array.from({ length: 65 }, (_, i) => ({ file_id: i + ".md", bytes: 65536 }))])
    assert.throws(() => project(response(JSON.stringify(rows))));
  assert.throws(() => project(response('[{"file_id":"x.md","bytes":1,"bytes":0}]')));
});

test("reads preserve empty text, CRLF and UTF-8 while rejecting invalid or mixed content", () => {
  const { project } = demo.prepare(request("guida.md"));
  for (const text of ["", "a\r\nb\r\n", "☕ città", "x".repeat(65536), "\u0001".repeat(65536)]) {
    const clean = response(text);
    assert.deepEqual(project({ content: [{ ...clean.content[0], _meta: { private: true } }] }), clean);
  }
  for (const bad of [response("\ud800"), response("\0"), response("é".repeat(32769)), { content: [] },
    { content: [{ type: "resource_link", uri: "file:///private" }] }, { ...response("private"), isError: true },
    { ...response("text"), structuredContent: {} }, { content: response("text").content.concat(response("more").content) }])
    assert.throws(() => project(bad));
});

test("snapshot binding rejects replacement, missing acknowledgments and the wrong profile", async t => {
  const a = { collection: "lab-orders", revision };
  const expected = "lab-orders@" + revision;
  assert.ok(matchesSnapshot(expected, a));
  assert.ok(matchesSnapshot("demo-v1", { collection: "demo-v1", revision }));
  assert.equal(matchesSnapshot(expected, { ...a, revision: randomUUID() }), false);
  for (const val of ["demo-v1", "lab-orders", "lab-other@" + revision]) assert.equal(matchesSnapshot(val, a), false);
  assert.equal(matchesSnapshot("demo-v1", undefined), false);
  let count = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "http://127.0.0.1:3001/sse");
    assert.equal(init.headers[snapshotHeader], expected);
    count++;
    return new Response(null, { status: count === 1 ? 409 : 200, headers: { "x-mcp-firewall-auth": "client" } });
  });
  for (let i = 0; i < 2; i++) {
    const transport = new FirewallTransport("test", expected);
    await assert.rejects(transport.start());
    assert.equal(transport.failure, "snapshot");
    await transport.close();
  }
  assert.equal(count, 2);
});

test("SDK bridge to Filesystem preserves boundaries across real MCP frames", { timeout: 12000 }, async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-doc-")));
  const path = join(dir, "client");
  writeFileSync(path, "synthetic-client", { mode: 0o600 });
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => { await client.close(); rmSync(dir, { recursive: true, force: true }); });
  const args = ["--import", "./tests/fixtures/agent-filesystem.mjs", "--import", "./tests/fixtures/agent-proxy.mjs",
    "packages/agent-bridge/dist/index.js", "stdio", "--profile", "filesystem",
    ...allow("guida.md"), ...allow("righe.txt"), ...allow("vuoto.txt"), ...allow("limite.txt")];
  await client.connect(new StdioClientTransport({ command: process.execPath, args,
    env: { NODE_ENV: "test", MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin", MCP_AGENT_KEY_FILE: path,
      MCP_DOWNSTREAM: "filesystem", MCP_FS_COLLECTION: "demo-v1", MCP_FS_REVISION: revision },
    stderr: "pipe" }), { timeout: 5000 });
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), [list, read]);
  assert.equal(JSON.parse((await client.callTool({ name: list, arguments: {} })).content[0].text).length, 4);
  for (const [id, text] of [["righe.txt", "Uno\r\nDue\r\n"], ["vuoto.txt", ""], ["limite.txt", "x".repeat(65536)]])
    assert.ok((await client.callTool(request(id))).content[0].text === text);
  const rejected = await client.callTool(request("guida.md"));
  assert.equal(rejected.isError, true);
  assert.equal(rejected.content[0].text, "Rejected by operator.");
});

test("RC6.3 inventory preserves unrelated IDs and volumes and accepts only the pinned base on first use", async t => {
  const { preserveInventory } = await import("../scripts/rc63/inventory.mjs");
  const current = {
    info: "engine", context: "unix:///docker.sock", volume: "one\ntwo", container: "first",
    image: "image", buildx: "BUILD ID                    NAME           STATUS      CREATED AT     DURATION\n" +
      "a".repeat(25) + "   docker/8.2     Completed   8 months ago   2m 41s",
  };
  const cli = ([name, op, sub]) => {
    assert.ok(["ls", "inspect", "--format"].includes(op) || (op === "history" && sub === "ls"));
    return name === "image" && op === "inspect" ? "base" : current[name];
  };
  const saved = [process.env.DOCKER_HOST, process.env.DOCKER_CONTEXT];
  delete process.env.DOCKER_HOST;
  delete process.env.DOCKER_CONTEXT;
  t.after(() => {
    for (const [i, key] of ["DOCKER_HOST", "DOCKER_CONTEXT"].entries())
      if (saved[i] !== undefined) process.env[key] = saved[i];
  });
  const verify = preserveInventory(cli);
  current.image = "image\nbase";
  assert.deepEqual(verify(), { volumes: 2, builds: 1 });
  for (const [key, changed] of Object.entries({ info: "other", volume: "two", container: "second",
    image: "image\nunknown", buildx: current.buildx.replace("a".repeat(25), "b".repeat(25)) })) {
    const old = current[key];
    current[key] = changed;
    assert.throws(verify);
    current[key] = old;
  }
});
