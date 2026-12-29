import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  JSONRPCMessageSchema, type JSONRPCMessage, type RequestId,
} from "@modelcontextprotocol/sdk/types.js";
import { frames } from "./transport.js";

// Admit only the handshake, cancellation and the two tool methods. Check
// request IDs before handing control to the SDK's cancellation map.
export class AgentStdio implements Transport {
  onmessage?: Transport["onmessage"];
  onclose?: Transport["onclose"];
  private phase: "initial" | "starting" | "started" | "ready" = "initial";
  private readonly active = new Set<RequestId>();
  private closed = false;

  async start() {
    process.stdout.once("error", () => void this.close());
    void this.read().catch(() => this.close());
  }

  private async read() {
    for await (const frame of frames(process.stdin, "\n")) {
      const message = JSONRPCMessageSchema.parse(JSON.parse(frame));
      if (!("method" in message)) throw Error();
      const { method, params } = message;
      if (!("id" in message)) {
        if (method === "notifications/initialized" && this.phase === "started") {
          this.phase = "ready";
        } else if (method === "notifications/cancelled" && this.phase === "ready") {
          const id = params?.requestId;
          if (typeof id !== "string" && typeof id !== "number") throw Error();
          this.active.delete(id);
          this.onmessage?.({ jsonrpc: "2.0", method, params: { requestId: id } });
          continue;
        } else throw Error();
      } else {
        const { id } = message;
        if (this.active.has(id) || this.active.size >= 4 || String(id).length > 128) throw Error();
        if (method === "initialize" && this.phase === "initial") {
          this.phase = "starting";
        } else if (this.phase !== "ready" || !["tools/list", "tools/call"].includes(method) ||
                   params?.task !== undefined || params?.cursor !== undefined) {
          await this.invalid(id);
          continue;
        }
        this.active.add(id);
      }
      this.onmessage?.(message);
    }
    await this.close();
  }

  private async write(message: JSONRPCMessage) {
    if (this.closed) return;
    await new Promise<void>((resolve, reject) => {
      process.stdout.write(JSON.stringify(message) + "\n", error => error ? reject(error) : resolve());
    });
  }

  private invalid(id: RequestId) {
    return this.write({ jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid request." } });
  }

  async send(message: JSONRPCMessage) {
    if (!("id" in message) || message.id === undefined || !this.active.delete(message.id)) throw Error();
    if ("error" in message) {
      await this.invalid(message.id);
      if (this.phase === "starting") await this.close();
      return;
    }
    if (this.phase === "starting") this.phase = "started";
    await this.write(message);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    process.stdin.destroy();
    this.onclose?.();
  }
}
