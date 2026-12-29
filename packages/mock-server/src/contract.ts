import { z } from "zod";

// No server initialization or environment reads in this public contract.
const ordineId = z.string().min(1).describe("ORD-101 o ORD-102");
export const lookup = {
  name: "verifica_stato_ordine",
  definition: {
    description: "Legge lo stato di un ordine di prova.",
    inputSchema: { ordineId },
    annotations: { readOnlyHint: true },
  },
} as const;

export const cancel = {
  name: "cancella_ordine",
  definition: {
    description: "Simula la cancellazione di un ordine.",
    inputSchema: { ordineId, motivo: z.string().optional() },
    annotations: { destructiveHint: true },
  },
} as const;
