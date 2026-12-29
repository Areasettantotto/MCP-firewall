import type { RequestRow } from "./supabase";

type Publication = { collection: string; revision: string; count: number };
export type Runtime = {
  adapter: "mock" | "time" | "filesystem";
  ready: boolean;
  publication: Publication | null;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const list = "filesystem__list_directory";
const read = "filesystem__read_text_file";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseRuntime(value: unknown): Runtime | null {
  if (!record(value)) return null;
  const { adapter, ready, publication } = value;
  if ((adapter !== "mock" && adapter !== "time" && adapter !== "filesystem") ||
      typeof ready !== "boolean" || Object.keys(value).length !== 3) return null;
  if (adapter !== "filesystem" || !ready)
    return publication === null ? { adapter, ready, publication: null } : null;
  if (!record(publication) || Object.keys(publication).length !== 3) return null;
  const { collection, revision, count } = publication;
  if (typeof collection !== "string" ||
      (collection !== "demo-v1" && !/^lab-[a-z0-9][a-z0-9-]{0,26}$/.test(collection)) ||
      typeof revision !== "string" || !uuid.test(revision) ||
      typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 100) return null;
  return { adapter, ready, publication: { collection, revision, count } };
}

export function requiresAsk(tool: string, runtime: Runtime | null) {
  return tool === read || (tool === list && !!runtime?.publication && runtime.publication.collection !== "demo-v1");
}

export function reviewFor(row: RequestRow, runtime: Runtime | null) {
  const active = runtime?.publication;
  const data = row.arguments_json;
  if (!active || !runtime.ready || !record(data) || data.collection !== active.collection ||
      data.revision !== active.revision || typeof row.id !== "string" || !uuid.test(row.id)) return null;
  const { collection, revision } = active;
  if (row.tool_name === list && Object.keys(data).length === 2)
    return { tool_name: list, collection, revision };
  const { file_id, bytes } = data;
  if (row.tool_name !== read || Object.keys(data).length !== 4 ||
      typeof file_id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$/.test(file_id) ||
      typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0 || bytes > 65536) return null;
  return { tool_name: read, collection, revision, file_id, bytes };
}
