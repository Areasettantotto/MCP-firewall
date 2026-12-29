import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema, ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { readKey } from "./credential.js";
import { catalog, failure, parseCall, project, validateCatalog } from "./mock.js";
import { AgentStdio } from "./stdio.js";
import { FirewallTransport } from "./transport.js";

const identity = { name: "mcp-firewall-bridge", version: "0.6.0-rc.6.1" };
const [mode, flag, profile, ...extra] = process.argv.slice(2);
const check = mode === "check";
const client = new Client(identity);
const server = new Server(identity, { capabilities: { tools: {} } });
let transport: FirewallTransport | undefined;
let category = "configuration";

async function discover(signal?: AbortSignal) {
  // Avoid compiling any server-provided output schema in the SDK's tool cache.
  const result = await client.request({ method: "tools/list" }, ListToolsResultSchema,
    { signal, timeout: 20_000 });
  validateCatalog(result);
}

async function start() {
  if ((!check && mode !== "stdio") || flag !== "--profile" || profile !== "mock" || extra.length)
    throw Error();
  transport = new FirewallTransport(readKey(process.env.MCP_AGENT_KEY_FILE));
  category = "transport";
  const timer = setTimeout(() => void transport?.close(), 20_000);
  try {
    await client.connect(transport, { timeout: 20_000 });
    category = "catalog";
    await discover();
    if (!client.transport) throw Error();
  } finally {
    clearTimeout(timer);
  }
  if (check) {
    await client.close();
    console.log(JSON.stringify({ ready: true, profile, tools: catalog.tools.length }));
    return;
  }

  const stdio = new AgentStdio();
  client.onclose = () => void stdio.close();
  server.onclose = () => void client.close();
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => void stdio.close());

  async function verify(signal: AbortSignal) {
    try {
      await discover(signal);
      signal.throwIfAborted();
    } catch {
      if (!signal.aborted) await client.close();
      throw Error();
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, async (_, { signal }) => {
    await verify(signal);
    return catalog;
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const call = parseCall(params);
    if (!call.success)
      return { isError: true, content: [{ type: "text", text: "Invalid tool or arguments." }] };
    try {
      // The mock adapter uses the SDK's 60 s timeout. Include the 90 s ASK window.
      const budget = AbortSignal.any([signal, AbortSignal.timeout(160_000)]);
      await verify(budget);
      return project(call.data, await client.request({ method: "tools/call", params: call.data }, CallToolResultSchema,
        { signal: budget, timeout: 160_000 }));
    } catch (error) {
      return failure(error);
    }
  });
  await server.connect(stdio);
}

try {
  await start();
} catch {
  await transport?.close();
  if (transport?.failure === "authentication") category = "authentication";
  if (check) console.log(JSON.stringify({ ready: false, profile: profile === "mock" ? profile : null,
    tools: 0, failure: category }));
  else console.error("Bridge unavailable (" + category + ").");
  process.exitCode = 1;
}
