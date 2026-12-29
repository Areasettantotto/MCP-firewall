// Operator validation against Docker. The test process uses ephemeral loopback keys only.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, call } from "./client.mjs";
import { fixtures } from "../scripts/rc41/contract.mjs";

export async function verifyFirewall(url, clientKey, adminKey, revision, snapshot) {
  const documents = snapshot?.documents ?? fixtures;
  const collection = snapshot?.summary.collection ?? "demo-v1";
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
  const health = await fetch(url + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok:true });
  const view = "runtime";
  assert.equal((await fetch(url + "/api/" + view)).status, 401);
  assert.equal((await api(view, "GET", undefined, clientKey)).status, 401);
  const runtime = await api(view);
  assert.equal(runtime.status, 200);
  assert.equal(runtime.headers.get("cache-control"), "no-store");
  assert.deepEqual(await runtime.json(), {
    adapter:"filesystem", ready:true, publication:{ collection, revision, count:documents.length }
  });
  assert.equal((await fetch(url + "/sse")).status, 401);
  assert.equal((await api("pending_approvals", "GET", undefined, clientKey)).status, 401);
  for (const [body, status] of [['{"synthetic-private":', 400], ["x".repeat(17000), 413]]) {
    const response = await fetch(url + "/api/approvals/example/decide", {
      method:"POST", headers:{ authorization:"Bearer " + adminKey, "content-type":"application/json" },
      body, signal:AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status);
    assert.equal(await response.text(), "Corpo della richiesta non valido");
  }
  const client = await connect(url, clientKey);
  try {
    assert.equal(client.getServerVersion()?.version, "0.5.0-rc.5");
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), [list, read]);
    await assert.rejects(call(client, list, {}), /bloccata/);
    await rule("*", "allow");
    await assert.rejects(call(client, list, {}), /bloccata/);
    await assert.rejects(call(client, "read_text_file", {}), /non valida/);
    const listGrant = await rule(list, "allow");
    if (snapshot) {
      await assert.rejects(call(client, list, {}), /bloccata/);
      assert.deepEqual(await rows("pending_approvals"), []);
      assert.equal((await api("policies/" + listGrant.id, "PATCH", { action: "ask" })).status, 200);
    }
    const listCall = call(client, list, {});
    if (snapshot) {
      listCall.catch(() => {});
      let item;
      for (let n = 0; n < 100 && !item; n++) {
        [item] = await rows("pending_approvals");
        if (!item) await sleep(30);
      }
      assert.equal(item?.tool_name, list);
      assert.deepEqual(item.arguments_json, { collection, revision });
      const route = "approvals/" + item.id + "/decide";
      const review = { tool_name:list, collection, revision };
      const approve = async review => (await api(route, "POST", { decision:"approved", review })).status;
      assert.equal(await approve(), 409);
      assert.equal(await approve({ ...review, revision:crypto.randomUUID() }), 409);
      assert.equal(await approve(review), 204);
    }
    const listResult = await listCall;
    assert.deepEqual(JSON.parse(listResult.content[0].text), documents.map(([file_id, text]) =>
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
      assert.deepEqual(row.arguments_json, { collection, revision, file_id, bytes: Buffer.byteLength(expected) });
      if (action === "revoked") await change("block");
      const route = "approvals/" + row.id + "/decide";
      const choice = { decision: action === "rejected" ? "rejected" : "approved", reason: "private" };
      if (snapshot && choice.decision === "approved") {
        const review = { tool_name:read, ...row.arguments_json };
        const attempt = async change => (await api(route, "POST", { ...choice, review:{ ...review, ...change } })).status;
        assert.equal(await attempt({ path:"invalid" }), 400);
        assert.equal(await attempt({ bytes:review.bytes === 0 ? 1 : 0 }), 409);
        choice.review = review;
      }
      assert.equal((await api(route, "POST", choice)).status, 204);
      assert.equal((await api(route, "POST", choice)).status, 409);
      await check;
      if (action === "revoked") await change("ask");
    }
    await review("guida.md", "rejected", documents[0][1]);
    await review("guida.md", "revoked", documents[0][1]);
    for (const [id, text] of documents) await review(id, "approved", text);
    const audit = await rows("audit_logs");
    assert.ok(audit.filter(a => a.tool_name === read && a.decision === "ask" && !a.is_error).length === documents.length);
    for (const row of audit) assert.deepEqual(row.arguments_json, {});
    assert.doesNotMatch(JSON.stringify(audit), /guida\.md|private|lab-orders|Ordine sintetico|caffè|doc-0|\/data/);
    assert.deepEqual(await rows("pending_approvals"), []);
  } finally { await client.close(); }
}
