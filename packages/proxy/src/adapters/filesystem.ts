import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ListToolsResultSchema, McpError, ToolListChangedNotificationSchema,
  type CallToolRequest, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { checkBytes, checkList, checkTools, reply, textOf } from "./filesystem-contract.js";
import { resolveSnapshot } from "./publication.js";
import type { AdapterHealth, DownstreamAdapter } from "./types.js";

const list = "filesystem__list_directory";
const read = "filesystem__read_text_file";
const alias = "^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$";
const listInput = z.strictObject({});
const readInput = z.strictObject({ file_id: z.string().max(52).regex(new RegExp(alias)) });
const catalog: Tool[] = [
  { name: list, description: "List published text documents.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: read, description: "Read a published text document after operator approval.",
    inputSchema: { type: "object", properties: { file_id: { type: "string", pattern: alias } },
      required: ["file_id"], additionalProperties: false } },
];

const invalid = () => new McpError(-32602, "Richiesta Filesystem non valida");
function parse(params: CallToolRequest["params"]) {
  if (params.name === list && listInput.safeParse(params.arguments ?? {}).success) return;
  if (params.name === read) {
    const value = readInput.safeParse(params.arguments);
    if (value.success) return value.data.file_id;
  }
  throw invalid();
}

export function createFilesystemAdapter(timeout: number, transport?: Transport): DownstreamAdapter {
  const client = new Client({ name: "firewall-client", version: "1.0.0" }, { capabilities: {} });
  const lifetime = new AbortController();
  const revision = z.uuid().parse(process.env.MCP_FS_REVISION);
  const { collection, files } = resolveSnapshot(process.env.MCP_FS_COLLECTION, revision);
  let status: AdapterHealth["status"] = "unavailable";
  const isolated = !transport;
  let active = 0;
  let started = false;
  function invalidate() {
    status = "unavailable";
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    if (isolated) process.stdin.pause();
    void client.close().catch(() => {});
  }
  function ready() {
    if (status !== "ready") throw new McpError(-32603, "Filesystem non disponibile");
  }
  client.onclose = invalidate;
  client.onerror = invalidate;
  client.setNotificationHandler(ToolListChangedNotificationSchema, invalidate);

  return {
    id: "filesystem",
    publication: () => ({ collection, revision, count: files.length }),
    async connect() {
      if (started || lifetime.signal.aborted) throw new Error("Adapter non riutilizzabile");
      started = true;
      status = "connecting";
      try {
        if (!transport) {
          if (process.env.MCP_FS_CHANNEL !== "stdio") throw new Error();
          process.stdin.once("end", invalidate);
          process.stdin.once("close", invalidate);
          process.stdout.on("error", invalidate);
          transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 524288 });
          process.stdin.resume();
        }
        await client.connect(transport, { timeout });
        checkTools(await client.request({ method: "tools/list" }, ListToolsResultSchema, { timeout }));
        lifetime.signal.throwIfAborted();
        status = "ready";
      } catch {
        invalidate();
        throw new Error("Avvio Filesystem fallito. Usare il launcher Filesystem");
      }
    },
    async listTools() { ready(); return { tools: structuredClone(catalog) }; },
    validate(params) { ready(); parse(params); },
    prepare(params, signal, action) {
      ready();
      const id = parse(params);
      if (collection !== "demo-v1" && action !== "ask") throw new McpError(-32002, "Chiamata bloccata dalla policy");
      const file = id === undefined ? undefined : files.find(f => f.alias === id);
      if (id !== undefined && (!file || action !== "ask")) throw invalid();
      const combined = AbortSignal.any([signal, lifetime.signal]);
      const approval = { collection, revision,
        ...(file && { file_id: file.alias, bytes: file.bytes }) };
      let used = false;
      return {
        approval, signal: combined,
        async dispatch() {
          ready();
          combined.throwIfAborted();
          if (used) throw invalid();
          used = true;
          if (active >= 2) throw new McpError(-32001, "Filesystem occupato");
          active++;
          try {
            const result = await client.request({ method: "tools/call", params: {
              name: file ? "read_text_file" : "list_directory",
              arguments: { path: file ? "/data/" + file.name : "/data" },
            } }, reply, { timeout, signal: combined });
            ready();
            combined.throwIfAborted();
            const text = textOf(result);
            if (file) {
              checkBytes(text, file);
              return { content: [{ type: "text", text }] };
            }
            checkList(text, files);
            const documents = files.map(({ alias: file_id, bytes }) => ({ file_id, bytes }))
              .sort((a, b) => a.file_id.localeCompare(b.file_id));
            return { content: [{ type: "text", text: JSON.stringify(documents) }] };
          } catch {
            if (!signal.aborted) invalidate();
            throw new McpError(-32603, "Chiamata Filesystem fallita");
          } finally {
            active--;
          }
        },
      };
    },
    async callTool() { throw invalid(); }, // No unbound dispatch.
    health() { return { status, toolCount: status === "ready" ? 2 : 0 }; },
    async close() { invalidate(); },
  };
}
