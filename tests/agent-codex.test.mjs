import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, existsSync, readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, isAbsolute, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { select } from "../packages/agent-bridge/dist/profiles.js";
import { environment, executable, registration, unregistered } from "../packages/agent-bridge/dist/launcher.js";
import { FirewallTransport } from "../packages/agent-bridge/dist/transport.js";

const time = select("time");
const read = "time__get_current_time", convert = "time__convert_time";
const args = { source_timezone: "UTC", target_timezone: "Asia/Tokyo", time: "12:00" };

test("Time pins the entire catalog and validates strict arguments", () => {
  assert.throws(() => select("other"));
  const [a, b] = structuredClone(time.catalog.tools);
  time.validate({ tools: [b, a] });
  for (const tools of [[a], [b, b], [a, b, a], [a, { ...b, description: "changed" }],
    [a, { ...b, inputSchema: { type: "object" } }]])
    assert.throws(() => time.validate({ tools }));
  assert.throws(() => time.validate({ tools: [a, b], nextCursor: "" }));
  for (const [name, data] of [["convert_time", args], ["cancella_ordine", {}], [read, { timezone: "../UTC" }],
    [convert, { ...args, time: "24:00" }], [convert, { ...args, extra: true }]])
    assert.equal(time.prepare({ name, arguments: data }), undefined);
  const call = time.prepare({ name: convert, arguments: args, _meta: { private: true } });
  assert.deepEqual(call.params, { name: convert, arguments: args });
});

test("Time projects only requested zones and verified, bounded structured results", () => {
  const call = time.prepare({ name: read, arguments: { timezone: "Europe/Rome" } });
  const data = { timezone: "Europe/Rome", datetime: "2026-01-01T10:00:00+01:00",
    day_of_week: "Thursday", is_dst: false };
  const block = { type: "text", text: JSON.stringify(data) };
  const good = { structuredContent: data, content: [block] };
  assert.deepEqual(call.project({ ...good, _meta: { secret: true } }), good);
  for (const bad of [{ isError: true }, { content: [block, block] }, { content: [{ type: "text", text: "private" }] },
    { structuredContent: { ...data, timezone: "UTC" } }, { structuredContent: { ...data, datetime: "private" } }])
    assert.throws(() => call.project({ ...good, ...bad }));
});

test("Codex settings use local paths, fixed budgets and a client-only environment", () => {
  const env = environment({ PATH: [".", process.cwd(), "/usr/bin"].join(delimiter),
    MCP_API_KEY: "private", MCP_APPROVAL_KEY: "private", SUPABASE_SERVICE_ROLE_KEY: "private",
    TELEGRAM_BOT_TOKEN: "private", NODE_OPTIONS: "private", OPENAI_API_KEY: "private" });
  assert.deepEqual(env, { PATH: realpathSync("/usr/bin") });
  assert.throws(() => executable({ PATH: "." }));
  const options = Object.fromEntries(registration("time").filter(a => a !== "-c").map(arg => {
    const i = arg.indexOf("=");
    return [arg.slice(0, i).replace(/^mcp_servers\.firewall_time\./, ""), JSON.parse(arg.slice(i + 1))];
  }));
  assert.equal(options.command, process.execPath);
  assert.ok(isAbsolute(options.args[0]));
  assert.deepEqual(options.args.slice(1), ["stdio", "--profile", "time"]);
  assert.deepEqual(options.env_vars, ["MCP_AGENT_KEY_FILE"]);
  assert.equal(options.tool_timeout_sec, 170);
  assert.equal(options.startup_timeout_sec, 20);
  assert.equal(options.required, true);
  assert.ok(unregistered("[]", "time"));
  assert.equal(unregistered('[{"name":"firewall_time","enabled":false}]', "time"), false);
  assert.equal(unregistered("{}", "mock"), false);
});

test("launcher rejects conflicts before proxy access and removes the private working directory", t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-launcher-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "codex"), "#!" + process.execPath + "\n" + `
    const fs = require("node:fs");
    if (process.argv.slice(2).join(" ") !== "mcp list --json" ||
        process.env.MCP_APPROVAL_KEY || process.env.MCP_AGENT_KEY_FILE ||
        (fs.statSync(".").mode & 0o077) || fs.readdirSync(".").length) process.exit(1);
    fs.writeFileSync(process.env.HOME + "/cwd", process.cwd());
    console.log('[{"name":"firewall_time","private":"private-fixture"}]');
  `, { mode: 0o700 });
  const run = spawnSync(process.execPath, ["packages/agent-bridge/dist/codex.js", "--profile", "time"], {
    env: { HOME: dir, PATH: dir, MCP_APPROVAL_KEY: "private-fixture", MCP_AGENT_KEY_FILE: "unused" },
    encoding: "utf8", timeout: 5000,
  });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr.trim(), "Codex unavailable (registration).");
  assert.equal(existsSync(readFileSync(join(dir, "cwd"), "utf8")), false);
});

test("repeated client cancellations release transport slots even without SSE replies", async t => {
  let stream;
  const headers = { "x-mcp-firewall-auth": "client", "content-type": "text/event-stream" };
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (init.method === "POST") {
      sent.push(JSON.parse(init.body).method);
      return new Response(null, { status: 202, headers });
    }
    return new Response(new ReadableStream({ start(controller) {
      stream = controller;
      stream.enqueue(Buffer.from("event: endpoint\ndata: /messages?sessionId=13a9767e-6b26-49bf-abbf-2ac5d9b737aa\n\n"));
    } }), { headers });
  });
  const transport = new FirewallTransport("test");
  await transport.start();
  for (let id = 1; id <= 20; id++) {
    await transport.send({ jsonrpc: "2.0", method: "tools/call", id });
    await transport.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } });
  }
  assert.equal(sent.length, 40);
  stream.close();
  await transport.close();
});

test("RC6.5 launcher excludes canonical npm bin directories even with a trailing slash", t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-path-")));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  mkdirSync(join(dir,"node_modules",".bin"), {recursive:true});
  symlinkSync(join(dir,"node_modules",".bin"),join(dir,"alias"));
  assert.equal(environment({PATH:[dir+"/node_modules/.bin/",dir+"/alias",dir].join(delimiter)}).PATH,dir);
});

test("RC6.5 early SSE result is withheld when the POST lacks client authentication", async t => {
  const headers = { "x-mcp-firewall-auth": "client", "content-type": "text/event-stream" };
  const posted = Promise.withResolvers();
  let stream;
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (init.method === "POST") {
      stream.enqueue(Buffer.from('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n'));
      return posted.promise;
    }
    return new Response(new ReadableStream({ start(controller) {
      stream = controller;
      stream.enqueue(Buffer.from("event: endpoint\ndata: /messages?sessionId=13a9767e-6b26-49bf-abbf-2ac5d9b737aa\n\n"));
    } }), { headers });
  });
  const transport = new FirewallTransport("test");
  const delivered=[];
  transport.onmessage = m=>delivered.push(m);
  await transport.start();
  const request = transport.send({jsonrpc:"2.0",method:"tools/list",id:1});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(delivered,[]);
  posted.resolve(new Response(null,{status:202}));
  await assert.rejects(request);
  assert.equal(transport.failure,"authentication");
  assert.deepEqual(delivered,[]);
});
