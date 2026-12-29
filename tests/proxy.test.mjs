import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, call } from "./client.mjs";

Object.assign(process.env, {
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_CHAT_ID: "",
  TELEGRAM_DAILY_SUMMARY_HOUR: "",
  SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_URL: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  MCP_API_KEY: "test",
  MCP_APPROVAL_KEY: "admin",
  NODE_ENV: "test",
});
const { matches, take } = await import("../packages/proxy/dist/policy.js");
const { ask, pending } = await import("../packages/proxy/dist/approvals.js");

test("glob e finestra mobile", () => {
  assert(matches("*a**b.*", "aab.c"));
  assert(!matches("foo*foo", "foo"));
  assert(!matches("a.b*", "acb"));
  assert(take("x", 1, 0));
  assert(!take("x", 1, 59999));
  assert(take("x", 1, 60000));
});

test("scadenza di 90 secondi", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const promise = ask({ tool_name: "x", arguments_json: {} }, new AbortController().signal);
  t.mock.timers.tick(89999);
  assert.equal(pending().length, 1);
  t.mock.timers.tick(1);
  assert.equal((await promise).decision, "timeout");
  assert.equal(pending().length, 0);
});

test("SSE → policy → stdio, decisioni e audit", { timeout: 20000 }, async (t) => {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const url = "http://127.0.0.1:" + port;
  const proxy = spawn(process.execPath, ["packages/proxy/dist/index.js"], {
    env: { ...process.env, PORT: String(port), MCP_APPROVAL_KEY: "admin", NODE_ENV: "test" },
    stdio: "inherit",
  });
  t.after(() => {
    proxy.kill();
  });
  for (let i = 0; i < 100; i++) {
    if ((await fetch(url + "/health").catch(() => null))?.ok) break;
    await sleep(50);
  }
  assert.deepEqual(await (await fetch(url + "/health")).json(), { ok: true });
  for (const route of ["/sse", "/messages", "/api/policies"]) {
    assert.equal((await fetch(url + route)).status, 401);
  }
  for (const [path, method, token] of [
    ["/sse", "GET", "admin"],
    ["/messages", "POST", "admin"],
    ["/sse", "GET", "incorrect"],
    ["/api/policies", "GET", "test"],
    ["/api/policies", "POST", "test"],
    ["/api/audit_logs", "GET", "incorrect"],
    ["/api/pending_approvals", "GET", "test"],
    ["/api/runtime", "GET", "test"],
    ["/api/approvals/example/decide", "POST", "test"],
  ]) {
    const response = await fetch(url + path, { method, headers: { authorization: "Bearer " + token } });
    assert.equal(response.status, 401, path);
  }
  const api = (path, method = "GET", data) =>
    fetch(url + "/api/" + path, {
      method,
      headers: { authorization: "Bearer admin", "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  const rows = async (path) => (await api(path)).json();
  assert.deepEqual(await rows("runtime"), { adapter:"mock", ready:true, publication:null });
  const client = await connect(url, "test");
  t.after(() => client.close());
  const read = "verifica_stato_ordine",
    remove = "cancella_ordine";
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [remove, read]);
  assert.match((await call(client, read)).content[0].text, /preparazione/);
  for (const decision of ["rejected", "approved"]) {
    const response = call(client, remove);
    const check =
      decision === "rejected"
        ? assert.rejects(response, /motivo test/)
        : response.then((r) => assert.match(r.content[0].text, /cancellato/));
    let row;
    for (let n = 0; n < 50 && !row; n++) {
      [row] = await rows("pending_approvals");
      if (!row) await sleep(20);
    }
    const route = "approvals/" + row.id + "/decide";
    assert.equal((await api(route, "POST", {})).status, 400);
    assert.equal((await api(route, "POST", { decision, reason: "motivo test" })).status, 204);
    assert.equal((await api(route, "POST", { decision })).status, 409);
    await check;
  }
  assert.match((await call(client, read)).content[0].text, /cancellato/);
  const rule = (await rows("policies")).find((p) => p.tool_pattern === read);
  await api("policies/" + rule.id, "PATCH", { enabled: false });
  const wildcard = await (
    await api("policies", "POST", {
      tool_pattern: "verifica_*",
      action: "block",
      enabled: true,
      max_calls_per_min: 30,
    })
  ).json();
  await assert.rejects(call(client, read), /bloccata/);
  await api("policies/" + wildcard.id, "DELETE");
  await api("policies/" + rule.id, "PATCH", { enabled: true, max_calls_per_min: 1 });
  await assert.rejects(call(client, read), /Limite/);
  const logs = await rows("audit_logs");
  assert.deepEqual(
    logs.map((r) => r.decision),
    ["block", "block", "allow", "ask", "ask", "allow"],
  );
  assert.doesNotMatch(JSON.stringify(logs), /motivo test/);
  assert(logs.some((r) => r.error_message === "MCP error -32004: Richiesta rifiutata"));
  assert.equal(logs[4].is_error, true);
  assert.equal(logs[3].is_error, false);

  const write = (await rows("policies")).find((p) => p.tool_pattern === remove);
  const blocked = assert.rejects(call(client, remove, { ordineId: "ORD-102" }), /Policy modificata/);
  let row;
  for (let n = 0; n < 50 && !row; n++) {
    [row] = await rows("pending_approvals");
    if (!row) await sleep(20);
  }
  assert.equal((await api("policies/" + write.id, "PATCH", { action: "block" })).status, 200);
  const accept = () => api("approvals/" + row.id + "/decide", "POST", { decision: "approved" });
  const results = await Promise.all([accept(), accept()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 409]);
  await blocked;
  const [event] = await rows("audit_logs");
  assert.equal(event.decision, "block");
  assert.equal(event.is_error, true);
  await api("policies/" + rule.id, "PATCH", { max_calls_per_min: 30 });
  assert.match((await call(client, read, { ordineId: "ORD-102" })).content[0].text, /spedito/);
  await assert.rejects(call(client, "unknown"), /bloccata/);
});

test("startup requires separate keys except in the loopback demo", async () => {
  const { bindHost } = await import("../packages/proxy/dist/config.js");
  const origin = "http://localhost:3000";
  const client = "synthetic-client";
  const admin = "synthetic-admin";
  for (const production of [true, false]) {
    for (const [a, b] of [[client, undefined], [undefined, admin], [client, client]]) {
      assert.throws(() => bindHost(production, a, b, false, origin), (error) =>
        /MCP_APPROVAL_KEY/.test(error.message) && !error.message.includes("synthetic"),
      );
    }
    assert.throws(() => bindHost(production, undefined, undefined, true, origin));
  }
  assert.throws(() => bindHost(true, undefined, undefined, false, origin));
  assert.throws(() => bindHost(false, undefined, undefined, false, "https://example.org"));
  assert.equal(bindHost(false, undefined, undefined, false, origin), "127.0.0.1");
  assert.equal(bindHost(false, client, admin, false, origin), "127.0.0.1");
  assert.equal(bindHost(true, client, admin, true, origin), "0.0.0.0");
});

const demoEnv = {
  ...process.env,
  NODE_ENV: "test",
  MCP_API_KEY: "",
  MCP_APPROVAL_KEY: "",
  TELEGRAM_BOT_TOKEN: "123:test",
  TELEGRAM_CHAT_ID: "12345",
  DASHBOARD_ORIGIN: "http://localhost:3000",
};
const demoFlag = "--local-telegram-demo";

test("Telegram requires two keys even with the legacy demo flag", () => {
  const check = (env, args = [demoFlag]) => {
    const result = spawnSync(process.execPath, ["packages/proxy/dist/config.js", ...args], {
      env: { ...demoEnv, ...env },
      encoding: "utf8",
    });
    return result.status;
  };
  assert.equal(check({}, []), 1);
  assert.equal(check({ TELEGRAM_CHAT_ID: "" }), 1);
  assert.equal(check({ TELEGRAM_BOT_TOKEN: "" }), 1);
  assert.equal(check({ DASHBOARD_ORIGIN: "https://example.org" }), 1);
  assert.equal(check({ MCP_API_KEY: "test" }), 1);
  assert.equal(check({ MCP_APPROVAL_KEY: "admin" }), 1);
  assert.equal(check({ MCP_API_KEY: "test", MCP_APPROVAL_KEY: "test" }), 1);
  assert.equal(check({
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
  }), 1);
  assert.equal(check({}), 1);
  const keys = { MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin" };
  assert.equal(check(keys, []), 0);
  assert.equal(check({ ...keys, TELEGRAM_CHAT_ID: "-12345" }), 1);
  assert.equal(check({ ...keys, TELEGRAM_BOT_TOKEN: "" }), 1);
  assert.equal(check({ ...keys, TELEGRAM_CHAT_ID: "" }), 1);
  const local = { TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" };
  assert.equal(check(local, []), 0);
  assert.equal(check({ ...local, SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SERVICE_ROLE_KEY: "fixture" }), 1);
});

for (const authenticated of [false, true]) {
  const mode = authenticated ? "authenticated Telegram" : "without Telegram or keys";
  test("local demo " + mode, { timeout: 15000 }, async (t) => {
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise((resolve) => listener.close(resolve));
    const url = "http://127.0.0.1:" + port;
    const keys = authenticated
      ? { MCP_API_KEY: "test", MCP_APPROVAL_KEY: "admin" }
      : { TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" };
    const proxy = spawn(process.execPath, [
      "--import", "./tests/telegram-stub.mjs", "packages/proxy/dist/index.js",
    ], {
      env: { ...demoEnv, ...keys, PORT: String(port) },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => proxy.kill());
    let events = "";
    proxy.stdout.on("data", (chunk) => { events += chunk; });
    for (let i = 0; i < 100; i++) {
      if ((await fetch(url + "/health").catch(() => null))?.ok &&
        (!authenticated || events.includes("getUpdates"))) break;
      assert.equal(proxy.exitCode, null);
      await sleep(50);
    }
    assert.equal(events.includes("getUpdates"), authenticated);
    const origin = demoEnv.DASHBOARD_ORIGIN;
    const api = (path, headers = {}) => fetch(url + "/api/" + path, { headers: { origin, ...headers } });
    assert.equal((await api("policies", { origin: "https://example.org" })).status, 403);
    if (authenticated) {
      assert.equal((await api("policies")).status, 401);
      assert.equal((await api("policies", { authorization: "Bearer test" })).status, 401);
      assert.equal((await api("policies", { authorization: "Bearer admin" })).status, 200);
      const client = await connect(url, "test");
      t.after(() => client.close());
      assert.match((await call(client, "cancella_ordine")).content[0].text, /cancellato/);
      assert.match(events, /sendMessage/);
      return;
    }
    const externalHost = get(url + "/api/policies", { headers: { host: "example.org" } });
    const [response] = await once(externalHost, "response");
    response.resume();
    assert.equal(response.statusCode, 403);
    const policies = await api("policies");
    assert.equal(policies.status, 200);
    assert.equal(policies.headers.get("access-control-allow-origin"), origin);
    assert.equal((await api("pending_approvals")).status, 200);
    const client = await connect(url);
    t.after(() => client.close());
    assert.match((await call(client, "verifica_stato_ordine")).content[0].text, /preparazione/);
    const result = call(client, "cancella_ordine");
    let row;
    for (let i = 0; i < 50 && !row; i++) {
      [row] = await (await api("pending_approvals")).json();
      if (!row) await sleep(20);
    }
    assert.ok(row);
    const decision = await fetch(url + "/api/approvals/" + row.id + "/decide", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ decision: "approved" }),
    });
    assert.equal(decision.status, 204);
    assert.match((await result).content[0].text, /cancellato/);
    assert.doesNotMatch(events, /sendMessage|getUpdates/);
    const [event] = await (await api("audit_logs")).json();
    assert.equal(event.decision, "ask");
    assert.equal(event.is_error, false);
  });
}

test("demo uses a fixed refusal message without operator text", { timeout: 15000 }, async (t) => {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const url = "http://127.0.0.1:" + port;
  const env = {
    ...demoEnv, PORT: String(port), NEXT_PUBLIC_PROXY_URL: url,
    TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "",
  };
  const proxy = spawn(process.execPath, ["packages/proxy/dist/index.js"], { env });
  t.after(() => proxy.kill());
  for (let i = 0; i < 100; i++) {
    if ((await fetch(url + "/health").catch(() => null))?.ok) break;
    await sleep(50);
  }
  const demo = spawn(process.execPath, ["tests/demo.mjs"], { env });
  t.after(() => demo.kill());
  const done = once(demo, "close");
  let output = "";
  for (const stream of [demo.stdout, demo.stderr]) stream.on("data", chunk => { output += chunk; });
  let row;
  for (let i = 0; i < 100 && !row; i++) {
    [row] = await (await fetch(url + "/api/pending_approvals")).json();
    if (!row) await sleep(50);
  }
  assert.ok(row);
  const response = await fetch(url + "/api/approvals/" + row.id + "/decide", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "rejected", reason: "sentinel-private" }),
  });
  assert.equal(response.status, 204);
  assert.equal((await done)[0], 1);
  assert.match(output, /Richiesta rifiutata/);
  assert.doesNotMatch(output, /sentinel-private/);
});
