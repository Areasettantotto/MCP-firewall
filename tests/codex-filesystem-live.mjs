// Only called by the opt-in Docker lifecycle with the two pinned labs and demo.
// The test controller retains the admin credential. Codex receives only a client file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtures } from "../scripts/rc41/contract.mjs";
import { list, read } from "@firewall/proxy/filesystem-public";
import { until } from "./fixtures/agent-loopback.mjs";
import { withCodex } from "./fixtures/codex-session.mjs";

export async function verifyAgent({ phase, state, snapshot }, url, config) {
  const revision = config.MCP_FS_REVISION;
  const collection = snapshot?.summary.collection ?? "demo-v1";
  const documents = snapshot?.documents ?? fixtures;
  const extra = snapshot ? ["--collection", collection, "--revision", revision, "--allow-read", "guida.md"] : [];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "firewall-codex-")));
  const env = { MCP_AGENT_KEY_FILE: join(dir, "client"), TEST_PORT: new URL(url).port };
  const api = async (path, body, method = body ? "POST" : "GET") => {
    const result = await fetch(url + "/api/" + path, {
      method, redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { authorization: "Bearer " + config.MCP_APPROVAL_KEY, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (body) return result.status;
    assert.equal(result.status, 200);
    return result.json();
  };
  const queue = () => api("pending_approvals");
  const check = flags => {
    const run = spawnSync(process.execPath, ["--import", "./tests/fixtures/agent-port.mjs",
      "packages/agent-bridge/dist/index.js", "check", "--profile", "filesystem", ...flags],
      { env, encoding: "utf8", timeout: 10000 });
    assert.equal(run.stderr, "");
    return JSON.parse(run.stdout);
  };
  try {
    writeFileSync(env.MCP_AGENT_KEY_FILE, config.MCP_API_KEY, { mode: 0o600 });
    assert.deepEqual(await queue(), []);
    const before = (await api("audit_logs")).length;
    if (state.previousFlags) assert.equal(check(state.previousFlags).failure, "snapshot");
    if (snapshot) assert.equal(check([]).failure, "snapshot");
    assert.equal(check(extra).ready, true);
    state.previousFlags = extra;
    const grant = (await api("policies")).find(rule => rule.tool_pattern === read);
    assert.equal(grant.action, "ask");
    const change = async action =>
      assert.equal(await api("policies/" + grant.id, { action }, "PATCH"), 200);

    await withCodex(dir, env, "filesystem", extra, async call => {
      const readAlias = file_id => call(read, { file_id });
      const invalid = await readAlias("vuoto.txt");
      assert.equal(invalid.isError, true);
      assert.equal(invalid.content[0].text, "Invalid tool or arguments.");
      assert.deepEqual(await queue(), []);
      assert.equal((await api("audit_logs")).length, before);

      async function review(tool, id, action) {
        const result = tool === list ? call(list, {}) : readAlias(id);
        result.catch(() => {});
        const row = await until(async () => (await queue())[0]);
        const document = documents.find(([alias]) => alias === id);
        const expected = { collection, revision,
          ...(id && { file_id: id, bytes: Buffer.byteLength(document[1]) }) };
        assert.equal(row.tool_name, tool);
        assert.deepEqual(row.arguments_json, expected);
        const route = "approvals/" + row.id + "/decide";
        const decision = action === "rejected" ? action : "approved";
        const review = { tool_name: tool, ...expected };
        if (phase === "B" && tool === read)
          assert.equal(await api(route, { decision: "approved", review: state.firstReview }), 409);
        if (phase === "A" && tool === read) state.firstReview = review;
        if (action === "revoked") await change("block");
        assert.equal(await api(route, { decision, review }), 204);
        const reply = await result;
        assert.equal(await api(route, { decision, review }), 409);
        assert.deepEqual(await queue(), []);
        if (action === "revoked") await change("ask");
        if (action !== "approved") {
          assert.equal(reply.isError, true);
          const text = action === "revoked" ? "Blocked by policy." : "Rejected by operator.";
          assert.deepEqual(reply.content, [{ type: "text", text }]);
          assert.equal(reply.structuredContent, undefined);
        }
        return reply;
      }
      const listing = snapshot ? await review(list, undefined, "approved") : await call(list, {});
      assert.deepEqual(JSON.parse(listing.content[0].text), documents.map(([file_id, text]) =>
        ({ file_id, bytes: Buffer.byteLength(text) })).sort((a, b) => a.file_id.localeCompare(b.file_id)));
      const approved = await review(read, "guida.md", "approved");
      assert.ok(approved.content[0].text === documents[0][1]);
      await review(read, snapshot ? "guida.md" : "righe.txt", "rejected");
      await review(read, "guida.md", "revoked");
    });
    const logs = await api("audit_logs");
    assert.equal(logs.length, before + 4);
    assert.doesNotMatch(JSON.stringify(logs), /guida\.md|righe\.txt|lab-orders|Ordine sintetico|caffè|doc-0/);
    console.log("RC6.3 | Codex", phase, "| elenco, alias, approvazione, rifiuto e revoca OK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
