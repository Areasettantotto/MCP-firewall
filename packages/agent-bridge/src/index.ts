import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema, ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { readKey } from "./credential.js";
import { failure } from "./mock.js";
import { isProfile, select } from "./profiles.js";
import { AgentStdio } from "./stdio.js";
import { FirewallTransport } from "./transport.js";

const identity = { name: "mcp-firewall-bridge", version: "0.6.0-rc.6.5" };
const [mode, flag, profile, ...extra] = process.argv.slice(2);
const check = mode === "check";
const client = new Client(identity);
const server = new Server(identity, { capabilities: { tools: {} } });
let transport: FirewallTransport | undefined;
let category = "configuration";

async function start() {
  if ((!check && mode !== "stdio") || flag !== "--profile" || !isProfile(profile))
    throw Error();
  const selected = select(profile, extra);
  const { catalog, prepare, validate } = selected;
  async function discover(signal?: AbortSignal) {
    // Do not compile server-provided output schemas in the SDK's cache.
    const result = await client.request({ method: "tools/list" }, ListToolsResultSchema,
      { signal, timeout: 20_000 });
    validate(result);
  }

  transport = new FirewallTransport(readKey(process.env.MCP_AGENT_KEY_FILE),
    "snapshot" in selected ? selected.snapshot : undefined);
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
    const call = prepare(params);
    if (!call)
      return { isError: true, content: [{ type: "text", text: "Invalid tool or arguments." }] };
    try {
      // Allow 90 s for ASK, up to 60 s downstream and 10 s for transport.
      const budget = AbortSignal.any([signal, AbortSignal.timeout(160_000)]);
      await verify(budget);
      return call.project(await client.request({ method: "tools/call", params: call.params },
        CallToolResultSchema,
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
  if (transport && transport.failure !== "transport") category = transport.failure;
  if (check) console.log(JSON.stringify({ ready: false, profile: isProfile(profile) ? profile : null,
    tools: 0, failure: category }));
  else console.error("Bridge unavailable (" + category + ").");
  process.exitCode = 1;
}
