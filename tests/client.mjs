import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";

export async function connect(url, token) {
  const client = new Client({ name: "firewall-test", version: "1.0.0" });
  const headers = token ? { Authorization: "Bearer " + token } : {};
  await client.connect(
    new SSEClientTransport(new URL("/sse", url), {
      requestInit: { headers },
    }),
  );
  return client;
}
export function call(client, name, args = { ordineId: "ORD-101" }) {
  return client.callTool({ name, arguments: args }, undefined, { timeout: 110_000 });
}
