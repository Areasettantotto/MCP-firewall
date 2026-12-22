import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const orders = new Map([
  ["ORD-101", "in preparazione"],
  ["ORD-102", "spedito"],
]);
const server = new McpServer({ name: "ordini-mock", version: "1.0.0" });
const ordineId = z.string().min(1).describe("ORD-101 o ORD-102");
const reply = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  isError,
});

server.registerTool(
  "verifica_stato_ordine",
  {
    description: "Legge lo stato di un ordine di prova.",
    inputSchema: { ordineId },
    annotations: { readOnlyHint: true },
  },
  ({ ordineId }) =>
    orders.has(ordineId)
      ? reply(ordineId + " • " + orders.get(ordineId))
      : reply("Ordine inesistente", true),
);

server.registerTool(
  "cancella_ordine",
  {
    description: "Simula la cancellazione di un ordine.",
    inputSchema: { ordineId, motivo: z.string().optional() },
    annotations: { destructiveHint: true },
  },
  ({ ordineId, motivo }) => {
    if (!orders.has(ordineId)) return reply("Ordine inesistente", true);
    orders.set(ordineId, "cancellato");
    return reply(ordineId + " cancellato" + (motivo ? " • " + motivo : ""));
  },
);

await server.connect(new StdioServerTransport());
console.error("Server MCP ordini pronto su stdio");
