import { fileURLToPath } from "node:url";
import { createStdioAdapter } from "./stdio.js";

export function createMockAdapter() {
  const entry = fileURLToPath(new URL("../../../mock-server/dist/index.js", import.meta.url));
  return createStdioAdapter("mock", process.execPath, [entry], [
    "verifica_stato_ordine",
    "cancella_ordine",
  ]);
}
