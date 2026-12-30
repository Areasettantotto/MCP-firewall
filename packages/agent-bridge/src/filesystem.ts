import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { CallToolRequest, CallToolResult, ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { catalog, fileId, labId, list, listInput, read, readInput } from "@firewall/proxy/filesystem-public";

const demo = ["guida.md", "righe.txt", "vuoto.txt", "limite.txt"];
const defaults = ["guida.md", "righe.txt"];
const documents = z.array(z.strictObject({
  file_id: fileId, bytes: z.number().int().min(0).max(65536),
})).min(1).max(100);

export function filesystemOptions(args: string[]) {
  let collection = "demo-v1", revision: string | undefined;
  const aliases = new Set<string>();
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (flag !== "--allow-read" && seen.has(flag)) throw Error();
    seen.add(flag);
    switch (flag) {
      case "--collection":
        collection = value === "demo-v1" ? value : labId.parse(value);
        break;
      case "--revision":
        revision = z.uuid().parse(value);
        break;
      case "--allow-read":
        if (aliases.has(value) || aliases.size >= 100) throw Error();
        aliases.add(fileId.parse(value));
        break;
      default: throw Error();
    }
  }
  if (collection === "demo-v1") {
    if ([...aliases].some(id => !demo.includes(id))) throw Error();
    if (!aliases.size) for (const id of defaults) aliases.add(id);
  } else if (!revision || !aliases.size) throw Error();
  return { snapshot: revision ? collection + "@" + revision : collection, aliases };
}

function output(result: CallToolResult, listing: boolean) {
  const [item] = result.content;
  if (result.isError || result.content.length !== 1 || item.type !== "text" ||
      result.structuredContent !== undefined) throw Error();
  const text = item.text;
  const bytes = Buffer.from(text);
  if (bytes.length > 65536 || bytes.toString() !== text || text.includes("\0")) throw Error();
  if (listing) {
    const rows = documents.parse(JSON.parse(text));
    if (JSON.stringify(rows) !== text || new Set(rows.map(row => row.file_id)).size !== rows.length ||
        rows.reduce((total, row) => total + row.bytes, 0) > 4194304) throw Error();
  }
  return { content: [{ type: "text" as const, text }] };
}

export function filesystemProfile(args: string[]) {
  const { snapshot, aliases } = filesystemOptions(args);
  return {
    snapshot,
    catalog: { tools: catalog },
    validate(result: ListToolsResult) {
      if (result.nextCursor !== undefined || result.tools.length !== catalog.length ||
          !catalog.every(expected => result.tools.some(tool => isDeepStrictEqual(tool, expected))))
        throw Error();
    },
    prepare(params: CallToolRequest["params"]) {
      if (params.name === list && listInput.safeParse(params.arguments ?? {}).success)
        return { params: { name: list, arguments: {} }, project: (r: CallToolResult) => output(r, true) };
      if (params.name !== read) return;
      const parsed = readInput.safeParse(params.arguments);
      if (!parsed.success || !aliases.has(parsed.data.file_id)) return;
      return { params: { name: read, arguments: parsed.data }, project: (r: CallToolResult) => output(r, false) };
    },
  };
}
