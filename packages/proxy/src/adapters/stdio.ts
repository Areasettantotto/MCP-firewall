import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  CallToolResultSchema, McpError, type CallToolRequest, type ListToolsResult,
} from "@modelcontextprotocol/sdk/types.js";
import type { AdapterHealth, DownstreamAdapter } from "./types.js";

// One process and one fixed, single-page catalog per proxy lifetime.
export function createStdioAdapter(
  id: string,
  command: string,
  args: string[],
  allowed: readonly string[],
): DownstreamAdapter {
  const client = new Client({ name: "firewall-client", version: "1.0.0" });
  let status: AdapterHealth["status"] = "unavailable";
  let catalog: ListToolsResult | undefined;
  let started = false;

  function unavailable() {
    status = "unavailable";
    catalog = undefined;
  }
  client.onclose = unavailable;

  function ready() {
    if (!catalog) throw new McpError(-32603, "Downstream non disponibile");
    return catalog;
  }

  return {
    id,
    async connect() {
      if (started) throw new Error("Adapter già avviato");
      started = true;
      status = "connecting";
      try {
        await client.connect(new StdioClientTransport({ command, args }));
        const result = await client.listTools();
        const names = new Set(result.tools.map((tool) => tool.name));
        if (result.nextCursor !== undefined || result.tools.length !== allowed.length ||
            !allowed.every((name) => names.has(name)))
          throw new Error("Catalogo downstream inatteso");
        catalog = result;
        status = "ready";
      } catch (error) {
        unavailable();
        await client.close();
        throw error;
      }
    },
    async listTools() {
      return structuredClone(ready());
    },
    async callTool(params: CallToolRequest["params"], signal: AbortSignal) {
      signal.throwIfAborted();
      if (!ready().tools.some((tool) => tool.name === params.name))
        throw new McpError(-32002, "Chiamata bloccata dal catalogo");
      return CallToolResultSchema.parse(
        await client.callTool(params, CallToolResultSchema, { signal }),
      );
    },
    health() {
      return { status, toolCount: catalog?.tools.length ?? 0 };
    },
    async close() {
      unavailable();
      await client.close();
    },
  };
}
