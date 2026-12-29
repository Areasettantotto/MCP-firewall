import { digest, prepare } from "../../packages/proxy/src/adapters/filesystem-contract.js";

const maxInput = 8 * 1024 * 1024;
const invalid = "Raccolta non valida";
export class CollectionError extends Error {}

function requireValid(condition, message = invalid) {
  if (!condition) throw new CollectionError(message);
}

// Parse only the two allowed object shapes. JSON.parse handles individual quoted
// strings, never whole objects, so escaped duplicate names cannot overwrite fields.
function parse(source) {
  let pos = 0;
  function space() {
    while (pos < source.length && " \t\r\n".includes(source[pos])) pos++;
  }
  function consume(char) {
    space();
    if (source[pos] !== char) return false;
    pos++;
    return true;
  }
  function string() {
    requireValid(consume('"'));
    const start = pos - 1;
    while (pos < source.length) {
      const c = source[pos++];
      if (c === "\\") pos++;
      if (c === '"') {
        const value = JSON.parse(source.slice(start, pos));
        requireValid(value.isWellFormed(), "Unicode non valido");
        return value;
      }
    }
    throw new CollectionError(invalid);
  }
  function object(fields) {
    requireValid(consume("{"));
    const values = new Map();
    do {
      const key = string();
      requireValid(Object.hasOwn(fields, key) && !values.has(key), "Campo sconosciuto o duplicato");
      requireValid(consume(":"));
      values.set(key, fields[key]());
    } while (consume(","));
    requireValid(consume("}") && values.size === Object.keys(fields).length);
    return Object.fromEntries(values);
  }
  function documents() {
    requireValid(consume("["));
    const entries = [];
    do {
      requireValid(entries.length < 100, "Troppi documenti");
      const doc = object({ file_id: string, text: string });
      entries.push([doc.file_id, doc.text]);
    } while (consume(","));
    requireValid(consume("]"));
    return entries;
  }
  const input = object({
    schema() {
      requireValid(consume("1"), "Versione non supportata");
      return 1;
    },
    collection: string,
    documents,
  });
  space();
  requireValid(pos === source.length && /^lab-[a-z0-9][a-z0-9-]{0,26}$/.test(input.collection));
  return input;
}

async function parseCollection(stream) {
  // A fixed buffer also bounds memory for streams split into many tiny chunks.
  const buffer = Buffer.alloc(maxInput);
  let length = 0;
  try {
    for await (const chunk of stream) {
      requireValid(chunk instanceof Uint8Array && chunk.length <= maxInput - length,
        "Input oltre 8 MiB o formato non valido");
      buffer.set(chunk, length);
      length += chunk.length;
    }
    // Preserve a leading BOM so the strict JSON grammar rejects it.
    const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
      .decode(buffer.subarray(0, length));
    const { schema, collection, documents } = parse(source);
    documents.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const files = prepare(documents);
    const manifest = files.map(({ alias: file_id, bytes, sha256 }) => ({ file_id, bytes, sha256 }));
    const fingerprint = digest(JSON.stringify({ schema, collection, documents: manifest }));
    const summary = { collection, count: files.length, bytes: files.reduce((n, file) => n + file.bytes, 0), fingerprint };
    return { summary, documents, files, manifest: { schema, collection, documents: manifest } };
  } catch (error) {
    if (error instanceof CollectionError) throw error;
    // Decoder, stream and JSON errors can contain private data.
    throw new CollectionError(invalid);
  } finally {
    buffer.fill(0, 0, length);
  }
}

export async function validateCollection(stream) {
  return (await parseCollection(stream)).summary;
}

export async function reviewedCollection(stream, expected) {
  requireValid(typeof expected === "string" && /^[a-f0-9]{64}$/.test(expected), "Impronta richiesta");
  const snapshot = await parseCollection(stream);
  requireValid(snapshot.summary.fingerprint === expected, "Impronta diversa dalla raccolta verificata");
  return snapshot;
}
