import { snapshotHeader } from "@firewall/proxy/filesystem-public";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { JSONRPCMessageSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

const origin = "http://127.0.0.1:3001";
const endpoint = /^\/messages\?sessionId=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
// Escaping one control byte as a JSON Unicode escape costs six wire bytes.
const filesystemFrame = 6 * 65536 + 4096;

// Bound bytes before decoding. Both the pinned SSE server and stdio use LF.
export async function* frames(source: AsyncIterable<Uint8Array>, delimiter: string, limit = 65536) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer: Buffer = Buffer.alloc(0);
  for await (const chunk of source) {
    buffer = Buffer.concat([buffer, chunk]);
    let end;
    while ((end = buffer.indexOf(delimiter)) >= 0) {
      if (end > limit) throw Error();
      yield decoder.decode(buffer.subarray(0, end));
      buffer = buffer.subarray(end + delimiter.length);
    }
    if (buffer.length > limit + delimiter.length - 1) throw Error();
  }
  if (buffer.length) throw Error();
}

// Deliberately support only the firewall's wire format. No EventSource
// reconnect, OAuth discovery, URL resolution, redirects or call replay.
export class FirewallTransport implements Transport {
  onmessage?: Transport["onmessage"];
  onclose?: Transport["onclose"];
  private readonly stop = new AbortController();
  private path?: string;
  // A fast SSE result can precede its POST response. Wait for authentication
  // on both legs before delivering that result to the SDK.
  private readonly pending = new Map<number, Promise<void>>();
  private readonly cancelled = new Set<number>();
  private readonly headers: Record<string, string>;
  failure: "authentication" | "snapshot" | "transport" = "transport";

  constructor(key: string, private readonly snapshot?: string) {
    this.headers = { Authorization: "Bearer " + key };
  }

  private verify(response: Response, expected: number) {
    if (response.status === 401 || response.status === 403 ||
        (response.status === expected && response.headers.get("x-mcp-firewall-auth") !== "client")) {
      this.failure = "authentication";
      throw Error();
    }
    if (response.status !== expected) throw Error();
  }

  async start() {
    const response = await fetch(origin + "/sse", {
      headers: { ...this.headers, Accept: "text/event-stream",
        ...(this.snapshot && { [snapshotHeader]: this.snapshot }) },
      redirect: "error", signal: this.stop.signal,
    });
    if (this.snapshot && (response.status === 409 ||
        (response.status === 200 && response.headers.get(snapshotHeader) !== "matched"))) {
      this.failure = "snapshot";
      throw Error();
    }
    this.verify(response, 200);
    if (!response.body || response.headers.get("content-type") !== "text/event-stream") throw Error();
    const events = frames(response.body, "\n\n", this.snapshot ? filesystemFrame : undefined);
    const first = await events.next();
    const prefix = "event: endpoint\ndata: ";
    if (first.done || !first.value.startsWith(prefix)) throw Error();
    const path = first.value.slice(prefix.length);
    if (!endpoint.test(path)) throw Error();
    this.path = path;
    void this.receive(events).catch(() => this.close());
  }

  private async receive(events: AsyncIterable<string>) {
    const prefix = "event: message\ndata: ";
    for await (const event of events) {
      if (event === ": ping") continue;
      if (!event.startsWith(prefix)) throw Error();
      const message = JSONRPCMessageSchema.parse(JSON.parse(event.slice(prefix.length)));
      // Includes tools/list_changed. Invalidate this session on any unsolicited request.
      if ("method" in message || typeof message.id !== "number") throw Error();
      if (this.cancelled.delete(message.id)) continue;
      const accepted = this.pending.get(message.id);
      if (!accepted) throw Error();
      await accepted;
      this.pending.delete(message.id);
      this.stop.signal.throwIfAborted();
      if (!this.cancelled.delete(message.id)) this.onmessage?.(message);
    }
    await this.close();
  }

  async send(message: JSONRPCMessage) {
    if (!this.path || this.pending.size >= 12) {
      await this.close();
      throw Error();
    }
    if ("method" in message && message.method === "notifications/cancelled") {
      const id = message.params?.requestId;
      if (typeof id !== "number" || !this.pending.has(id)) return;
      // Do not let a cancellation overtake its request on another HTTP connection.
      await this.pending.get(id);
      if (!this.pending.has(id)) return;
      await this.post(this.path, message);
      // The SDK suppresses responses to cancelled calls. Release their slots
      // while tolerating a bounded number of late results already on the wire.
      if (this.pending.delete(id)) {
        this.cancelled.add(id);
        if (this.cancelled.size > 16) this.cancelled.delete(this.cancelled.values().next().value!);
      }
      return;
    }
    const accepted = this.post(this.path, message);
    if ("id" in message && typeof message.id === "number") this.pending.set(message.id, accepted);
    await accepted;
  }

  private async post(path: string, message: JSONRPCMessage) {
    try {
      const response = await fetch(origin + path, {
        method: "POST", redirect: "error", body: JSON.stringify(message),
        headers: { ...this.headers, "Content-Type": "application/json" },
        signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(20_000)]),
      });
      this.verify(response, 202);
      await response.body?.cancel();
    } catch {
      await this.close();
      throw Error();
    }
  }

  async close() {
    if (this.stop.signal.aborted) return;
    this.stop.abort();
    this.onclose?.();
  }
}
