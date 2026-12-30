// Test-only loopback double. Use the SDK's real SSE framing, the proxy's
// invocation path and a real stdio mock without a listening socket.
import { EventEmitter } from "node:events";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { matchesSnapshot, snapshotHeader, read } from "@firewall/proxy/filesystem-public";
import { downstream } from "../../packages/proxy/dist/downstream.js";
import { invoke } from "../../packages/proxy/dist/invoke.js";
import { decide, pending } from "../../packages/proxy/dist/approvals.js";

const server = new Server({ name: "test", version: "1" }, { capabilities: { tools: {} } });
let lists = 0;
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const result = await downstream.listTools();
  if (++lists > 1 && process.env.TEST_DRIFT) result.tools[0].description = "private-fixture";
  return result;
});
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const result = invoke(params, signal);
  if (params.name === read && process.env.NODE_ENV === "test" &&
      downstream.publication?.().collection === "demo-v1") setImmediate(async () => {
    const [row] = pending();
    if (row) await decide(row.id, { decision: row.arguments_json.file_id === "guida.md" ? "rejected" : "approved" });
  });
  if (params.name === "cancella_ordine") setImmediate(async () => {
    const [row] = pending();
    if (row) await decide(row.id, { decision: "rejected", reason: "private-fixture" });
  });
  return result;
});
const headers = { "x-mcp-firewall-auth": "client", "content-type": "text/event-stream" };
const origin = "http://127.0.0.1:3001";
let transport;
globalThis.fetch = async (url, init) => {
  if (init.redirect !== "error" || init.headers.Authorization !== "Bearer synthetic-client")
    return new Response(null, { status: 401 });
  if (url === origin + "/sse" && !transport) {
    if (init.headers[snapshotHeader] !== undefined) {
      if (!matchesSnapshot(init.headers[snapshotHeader], downstream.publication?.()))
        return new Response(null, { status: 409 });
      headers[snapshotHeader] = "matched";
    }
    await downstream.connect();
    const res = new EventEmitter();
    const body = new ReadableStream({
      start(controller) {
        res.writeHead = () => {};
        res.write = chunk => controller.enqueue(Buffer.from(chunk));
        res.end = () => controller.close();
      },
    });
    transport = new SSEServerTransport("/messages", res);
    await server.connect(transport);
    init.signal.addEventListener("abort", async () => {
      await server.close();
      await downstream.close();
    });
    return new Response(body, { headers });
  }
  if (init.method !== "POST" || url !== origin + "/messages?sessionId=" + transport.sessionId)
    throw Error();
  await transport.handleMessage(JSON.parse(init.body));
  return new Response(null, { status: 202, headers });
};
