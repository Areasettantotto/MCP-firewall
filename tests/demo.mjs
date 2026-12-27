import { connect, call } from "./client.mjs";
import { config } from "dotenv";
if (process.env.NODE_ENV !== "test") config({ quiet: true });
let client;
try {
  client = await connect(
    process.env.NEXT_PUBLIC_PROXY_URL || "http://127.0.0.1:3001",
    process.env.MCP_API_KEY,
  );
  console.log((await client.listTools()).tools.map((t) => t.name));
  console.log((await call(client, "verifica_stato_ordine")).content);
  console.log("Apri la coda nella dashboard e decidi entro 90 secondi.");
  console.log(
    (await call(client, "cancella_ordine", { ordineId: "ORD-101", motivo: "Test MCP" })).content,
  );
} catch (error) {
  // A refusal can contain an operator's free-form reason.
  const messages = new Map([
    [-32001, "Limite per minuto superato"],
    [-32002, "Chiamata bloccata"],
    [-32003, "Tempo di approvazione scaduto"],
    [-32004, "Richiesta rifiutata"],
  ]);
  console.error(messages.get(error?.code) ?? "Demo non riuscita. Controlla il proxy e la configurazione.");
  process.exitCode = 1;
} finally {
  await client?.close();
}
