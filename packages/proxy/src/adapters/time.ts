import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema, ListToolsResultSchema, McpError, ToolListChangedNotificationSchema,
  type CallToolRequest, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AdapterHealth, DownstreamAdapter } from "./types.js";

const zone = z.string().max(80).regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/)
  .refine((value) => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
    catch { return false; }
  });
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const instant = z.object({
  timezone: zone, datetime: z.iso.datetime({ offset: true }),
  day_of_week: z.enum(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]),
  is_dst: z.boolean(),
});
const tools = [
  {
    name: "time__get_current_time", remote: "get_current_time",
    description: "Get the current time in an IANA time zone.",
    input: z.strictObject({ timezone: zone }), output: instant,
  },
  {
    name: "time__convert_time", remote: "convert_time",
    description: "Convert HH:MM between two IANA time zones.",
    input: z.strictObject({ source_timezone: zone, target_timezone: zone, time: clock }),
    output: z.object({ source: instant, target: instant }),
  },
];
const catalog: Tool[] = tools.map(({ name, description, input }) => ({
  name, description, inputSchema: z.toJSONSchema(input, { target: "draft-7" }) as Tool["inputSchema"],
}));

function resolve(params: CallToolRequest["params"]) {
  const tool = tools.find((entry) => entry.name === params.name);
  if (!tool) throw new McpError(-32002, "Chiamata bloccata dal catalogo");
  const parsed = tool.input.safeParse(params.arguments);
  if (!parsed.success) throw new McpError(-32602, "Parametri Time non validi");
  return { tool, args: parsed.data };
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
