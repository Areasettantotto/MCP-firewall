import { createMockAdapter } from "./mock.js";
import { createTimeAdapter } from "./time.js";
import { createFilesystemAdapter } from "./filesystem.js";
import type { DownstreamAdapter } from "./types.js";

export function createAdapter(id: string, timeout = 10000): DownstreamAdapter {
  switch (id) {
    case "mock":
      return createMockAdapter();
    case "time":
      return createTimeAdapter(timeout);
    case "filesystem":
      return createFilesystemAdapter(timeout);
    default:
      throw new Error("Adapter MCP non supportato");
  }
}
