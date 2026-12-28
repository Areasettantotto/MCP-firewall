// Operator validation against Docker. The test process uses ephemeral loopback keys only.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, call } from "./client.mjs";
import { fixtures } from "../scripts/rc41/contract.mjs";

export async function verifyFirewall(url, clientKey, adminKey, revision) {
  const list = "filesystem__list_directory";
  const read = "filesystem__read_text_file";
  const api = (path, method = "GET", data, token = adminKey) =>
    fetch(url + "/api/" + path, { method, signal: AbortSignal.timeout(5000),
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(data) });
  const rows = async path => (await api(path)).json();
  const rule = async (tool_pattern, action) => {
    const response = await api("policies", "POST", { tool_pattern, action, enabled: true, max_calls_per_min: 30 });
    assert.equal(response.status, 201);
    return response.json();
  };
  console.log("4/4 Controllo accessi e catalogo SSE");
  assert.equal((await fetch(url + "/health")).status, 200);
  assert.equal((await fetch(url + "/sse")).status, 401);
  assert.equal((await api("pending_approvals", "GET", undefined, clientKey)).status, 401);
  const client = await connect(url, clientKey);
  try {
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), [list, read]);
    await assert.rejects(call(client, list, {}), /bloccata/);
    await rule("*", "allow");
    await assert.rejects(call(client, list, {}), /bloccata/);
    await assert.rejects(call(client, "read_text_file", {}), /non valida/);
    await rule(list, "allow");
    const listResult = await call(client, list, {});
    assert.deepEqual(JSON.parse(listResult.content[0].text), fixtures.map(([file_id, text]) =>
      ({ file_id, bytes: Buffer.byteLength(text) })).sort((a,b) => a.file_id.localeCompare(b.file_id)));
    const document = { file_id: "guida.md" };
    const grant = await rule(read, "allow");
    await assert.rejects(call(client, read, document), /bloccata/);
    const change = async action => {
      assert.equal((await api("policies/" + grant.id, "PATCH", { action })).status, 200);
    };
    await change("ask");
    await assert.rejects(call(client, read, { ...document, path: "invalid" }), /non valida/);
    assert.deepEqual(await rows("pending_approvals"), []);
    console.log("Elenco verificato. Verifica rifiuto, revoca e approvazioni singole");
    async function review(file_id, action, expected) {
      const result = call(client, read, { file_id });
      const check = action === "approved" ? result.then(r => assert.ok(r.content[0].text === expected)) :
        assert.rejects(result, action === "revoked" ? /Policy modificata/ : /rifiutata$/);
      check.catch(() => {});
      let row;
      for (let n = 0; n < 100 && !row; n++) {
        [row] = await rows("pending_approvals");
        if (!row) await sleep(30);
      }
      assert.equal(row?.tool_name, read);
      assert.deepEqual(row.arguments_json, { collection: "demo-v1", revision, file_id, bytes: Buffer.byteLength(expected) });
      if (action === "revoked") await change("block");
      const route = "approvals/" + row.id + "/decide";
      const choice = { decision: action === "rejected" ? "rejected" : "approved", reason: "private" };
      assert.equal((await api(route, "POST", choice)).status, 204);
      assert.equal((await api(route, "POST", choice)).status, 409);
      await check;
      if (action === "revoked") await change("ask");
    }
    await review("guida.md", "rejected", fixtures[0][1]);
    await review("guida.md", "revoked", fixtures[0][1]);
    for (const [id, text] of fixtures) await review(id, "approved", text);
    const audit = await rows("audit_logs");
    assert.ok(audit.filter(a => a.tool_name === read && a.decision === "ask" && !a.is_error).length === 4);
    for (const row of audit) assert.deepEqual(row.arguments_json, {});
    assert.doesNotMatch(JSON.stringify(audit), /guida\.md|private|caffè|doc-0|\/data/);
    assert.deepEqual(await rows("pending_approvals"), []);
  } finally { await client.close(); }
}
