import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createAdapter } from "../packages/proxy/dist/adapters/registry.js";
import { createStdioAdapter } from "../packages/proxy/dist/adapters/stdio.js";

const read = "verifica_stato_ordine";
const remove = "cancella_ordine";
const request = { name: read, arguments: { ordineId: "ORD-101" } };
const signal = new AbortController().signal;

test("unsupported configuration stops startup before listening", () => {
  for (const id of ["unsupported", "constructor", "/bin/sh", ""]) {
    assert.throws(() => createAdapter(id), /non supportato/);
  }
  const result = spawnSync(process.execPath, ["packages/proxy/dist/index.js"], {
    env: { NODE_ENV: "test", MCP_DOWNSTREAM: "unsupported" }, encoding: "utf8", timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /MCP_DOWNSTREAM/);
  assert.doesNotMatch(result.stderr, /Proxy MCP pronto/);
});

test("mock retains its catalog, cancellation and closed state", async (t) => {
  const adapter = createAdapter("mock");
  t.after(() => adapter.close());
  await assert.rejects(adapter.callTool(request, signal), /non disponibile/);
  const connecting = adapter.connect();
  assert.equal(adapter.health().status, "connecting");
  await connecting;
  assert.deepEqual(adapter.health(), { status: "ready", toolCount: 2 });
  const result = await adapter.listTools();
  assert.deepEqual(result.tools.map((tool) => tool.name).sort(), [remove, read]);
  result.tools[0].name = "unknown";
  await assert.rejects(adapter.callTool({ name: "unknown" }, signal), /bloccata/);
  await assert.rejects(adapter.callTool({ ...request, name: remove }, AbortSignal.abort()),
    { name: "AbortError" });
  assert.match((await adapter.callTool(request, signal)).content[0].text, /in preparazione/);
  await adapter.close();
  assert.deepEqual(adapter.health(), { status: "unavailable", toolCount: 0 });
  await assert.rejects(adapter.listTools(), /non disponibile/);
  await assert.rejects(adapter.connect(), /già avviato/);
});

test("unexpected catalog fails startup and closes the transport", async () => {
  const adapter = createStdioAdapter("fixture", process.execPath,
    ["packages/mock-server/dist/index.js"], [read]);
  await assert.rejects(adapter.connect(), /Catalogo downstream inatteso/);
  assert.equal(adapter.health().status, "unavailable");
});

test("unexpected child exit invalidates discovery and dispatch", async (t) => {
  const adapter = createStdioAdapter("fixture", process.execPath, ["--input-type=module", "-e",
    'await import("./packages/mock-server/dist/index.js"); setTimeout(() => process.exit(0), 750);',
  ], [read, remove]);
  t.after(() => adapter.close());
  await adapter.connect();
  for (let n = 0; n < 100 && adapter.health().status === "ready"; n++) await sleep(30);
  assert.deepEqual(adapter.health(), { status: "unavailable", toolCount: 0 });
  await assert.rejects(adapter.listTools(), /non disponibile/);
  await assert.rejects(adapter.callTool(request, signal), /non disponibile/);
});

test("default adapter enforces policy and approval before real stdio dispatch", async (t) => {
  Object.assign(process.env, {
    NODE_ENV: "test", MCP_API_KEY: "", MCP_APPROVAL_KEY: "",
    TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", TELEGRAM_DAILY_SUMMARY_HOUR: "",
    SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "",
    DASHBOARD_ORIGIN: "http://localhost:3000",
  });
  delete process.env.MCP_DOWNSTREAM;
  const { downstream } = await import("../packages/proxy/dist/downstream.js");
  const { invoke } = await import("../packages/proxy/dist/invoke.js");
  const { pending, decide } = await import("../packages/proxy/dist/approvals.js");
  const { recent } = await import("../packages/proxy/dist/audit.js");
  assert.equal(downstream.id, "mock");
  t.after(() => downstream.close());
  await downstream.connect();
  await assert.rejects(invoke({ name: "unknown" }, signal), /bloccata/);
  assert.equal(recent[0].decision, "block");
  const cancel = invoke({ name: remove, arguments: { ...request.arguments, motivo: "private" } }, signal);
  await Promise.resolve();
  const [row] = pending();
  assert.equal(row.tool_name, remove);
  assert.match((await invoke(request, signal)).content[0].text, /in preparazione/);
  assert.equal(recent[0].decision, "allow");
  assert(await decide(row.id, { decision: "approved" }));
  assert.match((await cancel).content[0].text, /cancellato/);
  assert.equal(recent[0].decision, "ask");
  assert.deepEqual(recent[0].arguments_json, request.arguments);
  assert.match((await invoke(request, signal)).content[0].text, /cancellato/);
});
