// Test-only replacement for the external Python process. Count only dispatches
// which enter the adapter. Keep proxy authorization, approval and audit intact.
import { appendFileSync } from "node:fs";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createTimeAdapter } from "../../packages/proxy/dist/adapters/time.js";
import { downstream } from "../../packages/proxy/dist/downstream.js";

if (process.env.NODE_ENV !== "test" || downstream.id !== "time") throw Error();
const adapter = createTimeAdapter(5000, new StdioClientTransport({
  command: process.execPath, args: ["tests/fixtures/time-server.mjs"],
}));
Object.assign(downstream, adapter, {
  callTool(params, signal) {
    appendFileSync(process.env.TEST_DISPATCH_LOG, params.name + "\n");
    return adapter.callTool(params, signal);
  },
});
