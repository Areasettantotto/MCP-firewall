import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

// Public wire contract only. Never load a manifest, fixture or proxy configuration here.
export const labId = z.string().regex(/^lab-[a-z0-9][a-z0-9-]{0,26}$/);
export const snapshotHeader = "X-MCP-Firewall-Snapshot";
export const list = "filesystem__list_directory";
export const read = "filesystem__read_text_file";
const alias = "^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$";
export const listInput = z.strictObject({});
export const fileId = z.string().max(52).regex(new RegExp(alias));
export const readInput = z.strictObject({ file_id: fileId });
export const catalog: Tool[] = [
  { name: list, description: "List published text documents.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: read, description: "Read a published text document after operator approval.",
    inputSchema: { type: "object", properties: { file_id: { type: "string", pattern: alias } },
      required: ["file_id"], additionalProperties: false } },
];

export function matchesSnapshot(expected: string, active?: { collection: string; revision: string }) {
  if (!active) return false;
  return (active.collection === "demo-v1" && expected === "demo-v1") ||
    expected === active.collection + "@" + active.revision;
}
