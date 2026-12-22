import express from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { approvalKey, db, host, key, origin, port, telegram } from "./config.js";
import { startTelegram } from "./telegram.js";
import { connect, downstream } from "./downstream.js";
import { localRules, ruleInput } from "./policy.js";
import { choice, decide, expireStale, pending } from "./approvals.js";
import { invoke } from "./invoke.js";
import { recent } from "./audit.js";

function makeServer() {
  const server = new Server({ name: "MCP-firewall", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, ({ params }) => downstream.listTools(params));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => invoke(params, signal));
  return server;
}

const app = express();
app.disable("x-powered-by");
app.get("/health", (_req, res) => res.json({ ok: true }));
app.use((req, res, next) => {
  if (!key && !["localhost", "127.0.0.1", "[::1]"].includes(req.hostname)) return res.sendStatus(403);
  if (req.headers.origin) {
    if (req.headers.origin !== origin) return res.sendStatus(403);
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  const secret = req.path.toLowerCase().startsWith("/api/") ? approvalKey : key;
  if (secret) {
    const expected = Buffer.from("Bearer " + secret);
    const actual = Buffer.from(req.headers.authorization ?? "");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      return res.set("WWW-Authenticate", "Bearer").sendStatus(401);
  }
  res.set("Cache-Control", "no-store");
  next();
});

const sessions = new Map<string, SSEServerTransport>();
app.get("/sse", async (_req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  const server = makeServer();
  sessions.set(transport.sessionId, transport);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
  res.on("close", () => {
    clearInterval(heartbeat);
    sessions.delete(transport.sessionId);
  });
  await server.connect(transport);
});
app.post("/messages", async (req, res) => {
  const session = sessions.get(String(req.query.sessionId));
  if (!session) return res.sendStatus(404);
  await session.handlePostMessage(req, res);
});

app.use("/api", express.json({ limit: "16kb" }));
app.post("/api/approvals/:id/decide", async (req, res) => {
  const parsed = choice.safeParse(req.body);
  if (!parsed.success) return res.status(400).send("Decisione non valida");
  if (!(await decide(req.params.id, parsed.data)))
    return res.status(409).send("Richiesta scaduta o non disponibile");
  res.sendStatus(204);
});

// Local dashboard only. When configured, Supabase enforces access through RLS.
if (!db) {
  app.get("/api/pending_approvals", (_req, res) => res.json(pending()));
  app.get("/api/audit_logs", (_req, res) => res.json(recent));
  app.get("/api/policies", (_req, res) => res.json(localRules));
  app.post("/api/policies", (req, res) => {
    const parsed = ruleInput.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    if (localRules.some((r) => r.tool_pattern === parsed.data.tool_pattern))
      return res.status(409).send("Pattern già presente");
    const row = { ...parsed.data, id: randomUUID(), created_at: new Date().toISOString() };
    localRules.unshift(row);
    res.status(201).json(row);
  });
  app.patch("/api/policies/:id", (req, res) => {
    const row = localRules.find((r) => r.id === req.params.id);
    if (!row) return res.sendStatus(404);
    const parsed = ruleInput.partial().safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    if (localRules.some((r) => r !== row && r.tool_pattern === parsed.data.tool_pattern))
      return res.status(409).send("Pattern già presente");
    res.json(Object.assign(row, parsed.data));
  });
  app.delete("/api/policies/:id", (req, res) => {
    const index = localRules.findIndex((r) => r.id === req.params.id);
    if (index < 0) return res.sendStatus(404);
    localRules.splice(index, 1);
    res.sendStatus(204);
  });
}

await connect();
if (db) {
  void expireStale();
  setInterval(expireStale, 30000).unref();
}
let stopTelegram: (() => void) | undefined;
const http = app.listen(port, host, () => {
  console.error("Proxy pronto su http://" + host + ":" + port);
  if (telegram) {
    stopTelegram = startTelegram(decide);
    console.error(
      "Telegram attivo — long polling e riepilogo alle " +
        String(telegram.hour).padStart(2, "0") +
        ":00 locali",
    );
  } else {
    console.error("Telegram disabilitato — token o chat ID assente");
  }
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    stopTelegram?.();
    http.close();
    await Promise.all([...sessions.values()].map((s) => s.close()));
    await downstream.close();
  });
