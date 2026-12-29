import { existsSync } from "node:fs";
import { readBootstrap, installSnapshot } from "./adapters/publication.js";

async function start() {
  if (process.getuid?.() !== 10001 || existsSync("/var/run/docker.sock") ||
      existsSync("/run/docker.sock") || existsSync("/app/.env") || existsSync("/data"))
    throw Error();
  const { config, snapshot } = await readBootstrap(process.stdin);
  if (snapshot) installSnapshot(snapshot);
  Object.assign(process.env, config, {
    NODE_ENV: "production", MCP_DOWNSTREAM: "filesystem", MCP_FS_COLLECTION: snapshot?.collection ?? "demo-v1",
    MCP_FS_CHANNEL: "stdio", PORT: "3001",
  });
  if (snapshot) console.error("Manifest MCP verificato");
  await import("./index.js");
}
start().catch(() => {
  console.error("Avvio proxy isolato fallito");
  process.exit(1);
});
