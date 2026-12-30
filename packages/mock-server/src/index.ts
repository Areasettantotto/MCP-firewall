import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { lookup, cancel } from "./contract.js";

const orders = new Map([
  ["ORD-101", "in preparazione"],
  ["ORD-102", "spedito"],
]);
const server = new McpServer({ name: "ordini-mock", version: "1.0.0" });
const reply = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  isError,
});

server.registerTool(
  lookup.name,
  lookup.definition,
  ({ ordineId }) =>
    orders.has(ordineId)
      ? reply(ordineId + " • " + orders.get(ordineId))
      : reply("Ordine inesistente", true),
);

server.registerTool(
  cancel.name,
  cancel.definition,
  ({ ordineId, motivo }) => {
    if (!orders.has(ordineId)) return reply("Ordine inesistente", true);
    orders.set(ordineId, "cancellato");
    return reply(ordineId + " cancellato" + (motivo ? " • " + motivo : ""));
  },
);

await server.connect(new StdioServerTransport());
console.error("Server MCP ordini pronto su stdio");
