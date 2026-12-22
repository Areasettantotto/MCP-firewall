import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export const downstream = new Client({ name: "firewall-client", version: "1.0.0" });
export async function connect() {
  const mock = fileURLToPath(new URL("../../mock-server/dist/index.js", import.meta.url));
  await downstream.connect(new StdioClientTransport({ command: process.execPath, args: [mock] }));
}
