import { connect, call } from "./client.mjs";
import { config } from "dotenv";
config({ quiet: true });
const client = await connect(
  process.env.NEXT_PUBLIC_PROXY_URL || "http://127.0.0.1:3001",
  process.env.MCP_API_KEY,
);
try {
  console.log((await client.listTools()).tools.map((t) => t.name));
  console.log((await call(client, "verifica_stato_ordine")).content);
  console.log("Apri la coda nella dashboard e decidi entro 90 secondi.");
  console.log(
    (await call(client, "cancella_ordine", { ordineId: "ORD-101", motivo: "Test MCP" })).content,
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
