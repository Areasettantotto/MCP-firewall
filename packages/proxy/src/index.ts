import express, { type ErrorRequestHandler } from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { approvalKey, db, host, key, origin, port, telegram } from "./config.js";
import { startTelegram } from "./telegram.js";
import { matchesSnapshot, snapshotHeader } from "./adapters/filesystem-public.js";
import { downstream } from "./downstream.js";
import { localRules, ruleInput } from "./policy.js";
import { choice, decide, expireStale, pending } from "./approvals.js";
import { invoke } from "./invoke.js";
import { recent } from "./audit.js";

function makeServer(session: AbortSignal) {
  const server = new Server({ name: "MCP-firewall", version: "0.5.0-rc.5" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, ({ params }) => downstream.listTools(params));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) =>
    invoke(params, AbortSignal.any([signal, session])));
  return server;
}

const app = express();
app.disable("x-powered-by");
app.get("/health", (_req, res) => {
  const ok = downstream.health().status === "ready";
  res.status(ok ? 200 : 503).json({ ok });
});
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
  // Let the bridge distinguish an authenticated session from the keyless demo.
  if (key && (req.path === "/sse" || req.path === "/messages"))
    res.set("X-MCP-Firewall-Auth", "client");
  res.set("Cache-Control", "no-store");
  next();
});

const sessions = new Map<string, SSEServerTransport>();
app.get("/sse", async (req, res) => {
  // Opt-in constraint on this immutable session. No publication metadata in the reply.
  const expected = req.get(snapshotHeader);
  if (expected !== undefined) {
    if (!key || downstream.health().status !== "ready" ||
        !matchesSnapshot(expected, downstream.publication?.())) return res.sendStatus(409);
    res.set(snapshotHeader, "matched");
  }
  const transport = new SSEServerTransport("/messages", res);
  const session = new AbortController();
  const server = makeServer(session.signal);
  sessions.set(transport.sessionId, transport);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
  res.on("close", () => {
    session.abort();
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

// Do not forward JSON parser diagnostics (which can include request fragments)
// to the dashboard or Express's default error logger.
const invalidBody: ErrorRequestHandler = (error, _req, res, _next) => {
  const status = error?.status === 413 ? 413 : error?.status === 415 ? 415 : 400;
  res.status(status).type("text").send("Corpo della richiesta non valido");
};
app.use("/api", express.json({ limit: "16kb" }), invalidBody);
app.post("/api/approvals/:id/decide", async (req, res) => {
  const parsed = choice.safeParse(req.body);
  if (!parsed.success) return res.status(400).send("Decisione non valida");
  if (!(await decide(req.params.id, parsed.data)))
    return res.status(409).send("Richiesta scaduta o non disponibile");
  res.sendStatus(204);
});

// This view never returns Supabase rows. Queue access still goes through RLS.
app.get("/api/runtime", (_req, res) => {
  const ready = downstream.health().status === "ready";
  res.json({ adapter: downstream.id, ready, publication: ready ? downstream.publication?.() ?? null : null });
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

await downstream.connect();
if (db) {
  void expireStale();
  setInterval(expireStale, 30000).unref();
}
let stopTelegram: (() => void) | undefined;
const http = app.listen(port, host, () => {
  console.error("Proxy MCP pronto");
  if (telegram) {
    stopTelegram = startTelegram(decide);
    console.error("Telegram attivo — long polling e riepilogo giornaliero");
  } else {
    console.error("Telegram disabilitato — token o chat ID assente");
  }
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    stopTelegram?.();
    http.close();
    // Invalidate all document bindings before draining SSE connections.
    if (downstream.id === "filesystem") await downstream.close();
    await Promise.all([...sessions.values()].map((s) => s.close()));
    if (downstream.id !== "filesystem") await downstream.close();
  });
