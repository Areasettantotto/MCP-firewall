import { z } from "zod";
import type { Readable } from "node:stream";
import { digest, prepare, fixtures } from "./filesystem-contract.js";

const settings = z.strictObject({
  MCP_FS_REVISION: z.uuid(),
  MCP_API_KEY: z.string().trim().min(1),
  MCP_APPROVAL_KEY: z.string().trim().min(1),
  MCP_DOWNSTREAM_TIMEOUT_MS: z.string().optional(),
  DASHBOARD_ORIGIN: z.string().optional(),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  TELEGRAM_DAILY_SUMMARY_HOUR: z.string().optional(),
});

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const collectionId = z.string().regex(/^lab-[a-z0-9][a-z0-9-]{0,26}$/);
const custom = settings.extend({
  publication: z.strictObject({ mode: z.literal("snapshot"), collection: collectionId, fingerprint: hash }),
});
const manifest = z.strictObject({
  schema: z.literal(1), collection: collectionId, revision: z.uuid(),
  documents: z.array(z.strictObject({
    file_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$/),
    bytes: z.number().int().min(0).max(65536), sha256: hash,
  })).min(1).max(100),
});

function verify(raw: unknown, header: z.infer<typeof custom>) {
  const { schema, collection, revision, documents } = manifest.parse(raw);
  if (collection !== header.publication.collection || revision !== header.MCP_FS_REVISION ||
      digest(JSON.stringify({ schema, collection, documents })) !== header.publication.fingerprint)
    throw Error();
  let total = 0;
  const files = documents.map(({ file_id: alias, bytes, sha256 }, i) => {
    total += bytes;
    if (total > 4194304 || (i && documents[i - 1].file_id >= alias)) throw Error();
    return Object.freeze({ alias, bytes, sha256, name: "doc-" + i + ".txt" });
  });
  return Object.freeze({ collection, revision, files: Object.freeze(files) });
}

type Snapshot = ReturnType<typeof verify>;
let active: Snapshot | undefined;
export const hasCustomSnapshot = () => active !== undefined;
export function installSnapshot(snapshot: Snapshot) {
  if (active) throw Error();
  active = snapshot;
}
export function resolveSnapshot(collection: string | undefined, revision: string) {
  if (!active && collection === "demo-v1") return { collection, files: prepare(fixtures) };
  if (!active || active.collection !== collection || active.revision !== revision) throw Error();
  return active;
}

// The launcher emits compact JSON. Re-encoding rejects duplicate keys and ambiguous encodings.
function decode(bytes: Buffer) {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  if (JSON.stringify(value) !== text) throw Error();
  return value;
}

export function readBootstrap(input: Readable, timeout = 15000) {
  return new Promise<{ config: z.infer<typeof settings>; snapshot?: Snapshot }>((resolve, reject) => {
    let header: z.infer<typeof custom> | undefined;
    const frame = Buffer.alloc(32768);
    let used = 0;
    const timer = setTimeout(fail, timeout);
    function done() {
      clearTimeout(timer);
      input.pause();
      input.off("data", receive).off("end", fail).off("error", fail).off("close", fail);
      frame.fill(0);
    }
    function fail() {
      done();
      reject(Error("Bootstrap non valido"));
    }
    function receive(chunk: Buffer) {
      try {
        for (let i = 0; i < chunk.length; i++) {
          if (used >= (header ? 32768 : 16384) - 1 && chunk[i] !== 10) throw Error();
          if (chunk[i] !== 10) {
            frame[used++] = chunk[i];
            continue;
          }
          const value = decode(frame.subarray(0, used));
          frame.fill(0, 0, used);
          used = 0;
          if (!header && value && typeof value === "object" && Object.hasOwn(value, "publication")) {
            header = custom.parse(value);
            continue;
          }
          if (i !== chunk.length - 1) throw Error();
          const snapshot = header ? verify(value, header) : undefined;
          const config = settings.parse(header ? Object.fromEntries(
            Object.entries(header).filter(([key]) => key !== "publication")) : value);
          if (config.MCP_API_KEY === config.MCP_APPROVAL_KEY) throw Error();
          done();
          resolve({ config, snapshot });
        }
      } catch { fail(); }
      finally { chunk.fill(0); }
    }
    input.once("error", fail).once("end", fail).once("close", fail).on("data", receive);
  });
}
