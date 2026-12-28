// The first stdin line is sent by the local launcher before the MCP pipe is connected.
// Keep credentials out of build layers, process arguments and Docker inspect.
import { z } from "zod";
import { existsSync } from "node:fs";

const settings = z.strictObject({
  MCP_FS_REVISION: z.uuid(),
  MCP_API_KEY: z.string().trim().min(1),
  MCP_APPROVAL_KEY: z.string().trim().min(1),
  MCP_DOWNSTREAM_TIMEOUT_MS: z.string().optional(),
  DASHBOARD_ORIGIN: z.string().optional(),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  TELEGRAM_DAILY_SUMMARY_HOUR: z.string().optional(),
});

async function start() {
  if (process.getuid?.() !== 10001 || existsSync("/var/run/docker.sock") ||
      existsSync("/run/docker.sock") || existsSync("/app/.env") || existsSync("/data"))
    throw Error();
  const frame = await new Promise<Buffer>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error()), 15000);
    let bytes = Buffer.alloc(0);
    function receive(chunk: Buffer) {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length > 16384) return reject(Error());
      if (!bytes.includes(10)) return;
      clearTimeout(timer);
      process.stdin.pause();
      process.stdin.off("data", receive);
      if (bytes.indexOf(10) !== bytes.length - 1) return reject(Error());
      resolve(bytes);
    }
    process.stdin.on("data", receive);
  });
  const config = settings.parse(JSON.parse(frame.toString("utf8")));
  frame.fill(0);
  Object.assign(process.env, config, {
    NODE_ENV: "production", MCP_DOWNSTREAM: "filesystem", MCP_FS_COLLECTION: "demo-v1",
    MCP_FS_CHANNEL: "stdio", PORT: "3001",
  });
  await import("./index.js");
}
start().catch(() => {
  console.error("Avvio proxy isolato fallito");
  process.exit(1);
});
