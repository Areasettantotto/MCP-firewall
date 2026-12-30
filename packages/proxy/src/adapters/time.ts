import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema, ListToolsResultSchema, McpError, ToolListChangedNotificationSchema,
  type CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import { catalog, matchTime, tools } from "./time-contract.js";
import type { AdapterHealth, DownstreamAdapter } from "./types.js";

function resolve(params: CallToolRequest["params"]) {
  const match = matchTime(params.name, params.arguments);
  if (match) return match;
  if (!tools.some(entry => entry.name === params.name))
    throw new McpError(-32002, "Chiamata bloccata dal catalogo");
  throw new McpError(-32602, "Parametri Time non validi");
}

function timeTransport() {
  const root = fileURLToPath(new URL("../../../../.venv-time/", import.meta.url));
  const launch = [
    "from importlib.metadata import version",
    "import runpy, sys",
    "if version('mcp-server-time') != '2026.11.18': sys.exit(1)",
    "runpy.run_module('mcp_server_time', run_name='__main__', alter_sys=True)",
  ].join("\n");
  // SDK adds inherited variables even with env: {}. Clear them before starting Python.
  return new StdioClientTransport({
    command: "/usr/bin/env",
    args: ["-i", "TZ=UTC", root + "bin/python", "-I", "-c", launch, "--local-timezone=UTC"],
    cwd: root, stderr: "ignore", maxBufferSize: 1024 * 1024,
  });
}

export function createTimeAdapter(timeout: number, transport = timeTransport()): DownstreamAdapter {
  const client = new Client({ name: "firewall-client", version: "1.0.0" });
  let status: AdapterHealth["status"] = "unavailable";
  let started = false;
  function unavailable() { status = "unavailable"; }
  function ensureReady() {
    if (status !== "ready") throw new McpError(-32603, "Time non disponibile");
  }
  client.onclose = unavailable;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    unavailable();
    void client.close().catch(() => {});
  });
  return {
    id: "time",
    async connect() {
      if (started) throw new Error("Adapter già avviato");
      started = true;
      status = "connecting";
      try {
        await client.connect(transport, { timeout });
        // Do not compile or publish schemas supplied by the child.
        const result = await client.request({ method: "tools/list" }, ListToolsResultSchema, { timeout });
        if (status !== "connecting" || result.nextCursor !== undefined ||
            !tools.every(({ remote }) => result.tools.filter((t) => t.name === remote).length === 1))
          throw new Error();
        status = "ready";
      } catch {
        unavailable();
        await client.close().catch(() => {});
        throw new Error("Avvio MCP Time fallito. Verificare .venv-time e requirements-time.txt");
      }
    },
    async listTools() {
      ensureReady();
      return { tools: structuredClone(catalog) };
    },
    validate(params) { ensureReady(); resolve(params); },
    async callTool(params, signal) {
      ensureReady();
      signal.throwIfAborted();
      const { tool, args } = resolve(params);
      try {
        const result = await client.request({
          method: "tools/call", params: { name: tool.remote, arguments: args },
        }, CallToolResultSchema, { signal, timeout });
        ensureReady();
        if (result.isError) throw new Error();
        const data = tool.output.parse(result.structuredContent);
        return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch {
        throw new McpError(-32603, "Chiamata MCP Time fallita");
      }
    },
    health() { return { status, toolCount: status === "ready" ? tools.length : 0 }; },
    async close() { unavailable(); await client.close(); },
  };
}
