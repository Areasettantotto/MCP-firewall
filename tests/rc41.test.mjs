import test from "node:test";
import assert from "node:assert/strict";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { fixtures, prepare, checkList, checkBytes, checkTools, textOf, verifyMcp } from "../scripts/rc41/contract.mjs";

const files = prepare(fixtures);
const tools = ["list_directory", "read_text_file"].map(name => ({ name, inputSchema: { type: "object" } }));
const listing = files.map(file => "[FILE] " + file.name).join("\n");
const reply = text => ({ content: [{ type: "text", text }], structuredContent: { content: text } });

test("RC4.1 manifest contains only metadata and respects individual and total limits", () => {
  assert.equal(files[3].bytes, 65536);
  assert.equal(files[2].bytes, 0);
  assert.ok(files[0].bytes > fixtures[0][1].length);
  assert.doesNotMatch(JSON.stringify(files), /caffè/);
  for (const invalid of [[], [fixtures[0], fixtures[0]], [[".env", ""]], [["../file.txt", ""]],
    [["file.txt", "a\0"]], [["file.txt", "x".repeat(65537)]],
    Array.from({ length: 65 }, (_, i) => [i + ".txt", fixtures[3][1]]),
    Array.from({ length: 101 }, (_, i) => [i + ".txt", ""])])
    assert.throws(() => prepare(invalid));
});

test("RC4.1 rejects mutable, ambiguous or incomplete tool catalogs", () => {
  for (const invalid of [{ tools: [tools[0]] }, { tools, nextCursor: "more" },
    { tools: [...tools, tools[0]] }, { tools: [...tools, { name: "write_file" }] },
    { tools: [...tools, { name: "unknown" }] }]) assert.throws(() => checkTools(invalid));
});

test("RC4.1 rejects unexpected entries and transformed or extra payloads", () => {
  assert.throws(() => checkList(listing + "\n[FILE] other.txt", files));
  assert.throws(() => checkList(listing.replace("[FILE]", "[DIR]"), files));
  assert.throws(() => checkBytes(fixtures[1][1].replaceAll("\r", ""), files[1]));
  assert.throws(() => checkBytes("X".repeat(65536), files[3]));
  for (const invalid of [{ ...reply("a"), isError: true }, { ...reply("a"), extra: true },
    { ...reply("a"), structuredContent: { content: "b" } },
    { ...reply("a"), content: [...reply("a").content, ...reply("b").content] }])
    assert.throws(() => textOf(invalid));
});

test("RC4.1 MCP handshake and exact transcript with a synthetic in-memory server", async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = new Server({ name: "fixture", version: "1" }, { capabilities: { tools: {} } });
  const calls = [];
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    calls.push([params.name, params.arguments.path]);
    return reply(calls.length === 1 ? listing : fixtures[calls.length - 2][1]);
  });
  await server.connect(serverSide);
  assert.equal(await verifyMcp(clientSide, files), 2);
  assert.deepEqual(calls, [["list_directory", "/data"],
    ...files.map(file => ["read_text_file", "/data/" + file.name])]);
});
