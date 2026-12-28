import { createHash } from "node:crypto";
import { z } from "zod";

export const digest = data => createHash("sha256").update(data).digest("hex");
export const fixtures = [
  ["guida.md", "# Guida sintetica\nCittà di prova — caffè ☕\n"],
  ["righe.txt", "Uno\r\nDue\r\n"],
  ["vuoto.txt", ""],
  ["limite.txt", "x".repeat(65536)],
];
export function requireSafe(ok, reason) {
  if (!ok) throw new Error(reason);
}

/** @param {string[][]} entries */
export function prepare(entries) {
  const aliases = new Set();
  let total = 0;
  requireSafe(entries.length > 0 && entries.length <= 100, "Numero documenti non valido");
  return entries.map(([alias, text], i) => {
    requireSafe(typeof alias === "string" && /^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$/.test(alias)
      && !aliases.has(alias), "Alias non valido");
    aliases.add(alias);
    requireSafe(typeof text === "string" && text.isWellFormed() && !text.includes("\0"), "Testo non valido");
    const bytes = Buffer.byteLength(text);
    total += bytes;
    requireSafe(bytes <= 65536 && total <= 4194304, "Limite dimensione superato");
    return { alias, name: "doc-" + i + ".txt", bytes, sha256: digest(text) };
  });
}

// Reviewed read-only surface of the pinned server. Only two names are ever called.
const known = new Set(["read_text_file", "read_file", "read_media_file", "read_multiple_files",
  "list_directory", "list_directory_with_sizes", "directory_tree", "search_files",
  "get_file_info", "list_allowed_directories"]);
/** @param {import("@modelcontextprotocol/sdk/types.js").ListToolsResult} catalog */
export function checkTools({ tools, nextCursor }) {
  const names = new Set(tools.map(t => t.name));
  requireSafe(nextCursor === undefined && names.size === tools.length && names.has("list_directory")
    && names.has("read_text_file") && tools.every(t => known.has(t.name)
      && t.annotations?.destructiveHint !== true), "Catalogo non conforme alla sola lettura");
}

export const reply = z.strictObject({
  content: z.tuple([z.strictObject({ type: z.literal("text"), text: z.string() })]),
  structuredContent: z.strictObject({ content: z.string() }),
  isError: z.literal(false).optional(),
});
export function textOf(result) {
  const parsed = reply.safeParse(result);
  requireSafe(parsed.success && parsed.data.content[0].text === parsed.data.structuredContent.content,
    "Risposta MCP non conforme");
  return parsed.data.structuredContent.content;
}
export function checkList(text, files) {
  const expected = files.map(f => "[FILE] " + f.name).sort();
  const actual = text.split("\n").sort();
  requireSafe(actual.length === expected.length && actual.every((line, i) => line === expected[i]),
    "Elenco diverso dal manifest");
}
export function checkBytes(text, file) {
  requireSafe(text.isWellFormed() && Buffer.byteLength(text) === file.bytes && digest(text) === file.sha256,
    "Contenuto diverso dal manifest");
}
