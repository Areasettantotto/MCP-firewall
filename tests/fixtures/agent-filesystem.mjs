// An in-memory downstream peer for SDK tests. Only the four built-in fixtures exist.
import { randomUUID } from "node:crypto";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { fixtures, prepare } from "../../scripts/rc41/contract.mjs";
import { createFilesystemAdapter } from "../../packages/proxy/dist/adapters/filesystem.js";
import { downstream } from "../../packages/proxy/dist/downstream.js";
import { localRules } from "../../packages/proxy/dist/policy.js";
import { list, read } from "@firewall/proxy/filesystem-public";

if (process.env.NODE_ENV !== "test" || downstream.id !== "filesystem" ||
    process.env.MCP_FS_COLLECTION !== "demo-v1") throw Error();
const files = prepare(fixtures);
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
const server = new Server({ name: "test", version: "1" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, () => ({
  tools: ["list_directory", "read_text_file"].map(name => ({ name, inputSchema: { type: "object" } })),
}));
server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
  const index = files.findIndex(file => "/data/" + file.name === params.arguments.path);
  const text = params.name === "list_directory" ? files.map(file => "[FILE] " + file.name).join("\n")
    : fixtures[index][1];
  return { content: [{ type: "text", text }], structuredContent: { content: text } };
});
await server.connect(serverSide);
Object.assign(downstream, createFilesystemAdapter(5000, clientSide));
for (const [tool_pattern, action] of [[list, "allow"], [read, "ask"]])
  localRules.push({ tool_pattern, action, id: randomUUID(), enabled: true,
    created_at: new Date().toISOString(), max_calls_per_min: 30 });
