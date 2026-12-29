import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, call } from "./client.mjs";

const tool = "filesystem__read_text_file";

// Each phase runs after the ordinary live checks, with the read rule still ASK.
// Keep only a public approval projection between launches, never a credential.
export async function exercise({ phase, state, snapshot }, url, config, stop) {
  const revision = config.MCP_FS_REVISION;
  assert.ok(!state.revisions.has(revision));
  state.revisions.add(revision);
  const api = (path, body) => fetch(url + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { authorization:"Bearer " + config.MCP_APPROVAL_KEY, "content-type":"application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  const queue = async () => {
    const response = await api("pending_approvals");
    assert.equal(response.status, 200);
    return response.json();
  };
  const approve = async ({ id, review }) =>
    (await api("approvals/" + id + "/decide", { decision:"approved", review })).status;
  async function pending(file_id) {
    for (let n = 0; n < 100; n++) {
      const row = (await queue()).find(item => item.arguments_json.file_id === file_id);
      if (row) {
        const file = snapshot.files.find(f => f.alias === file_id);
        assert.equal(row.tool_name, tool);
        assert.deepEqual(row.arguments_json, {
          collection:snapshot.summary.collection, revision, file_id, bytes:file.bytes,
        });
        return { id:row.id, review:{ tool_name:tool, ...row.arguments_json } };
      }
      await sleep(30);
    }
    assert.fail("Approvazione assente");
  }
  assert.deepEqual(await queue(), []);
  if (phase !== "A") assert.equal(await approve(state.old), 409);
  if (phase === "demo") {
    assert.equal(state.revisions.size, 3);
    assert.equal(await approve(state.second), 409);
    return;
  }
  const clients = [];
  function request(client, file_id) {
    const result = call(client, tool, { file_id });
    result.catch(() => {});
    return result;
  }
  try {
    const first = await connect(url, config.MCP_API_KEY);
    clients.push(first);
    const reading = request(first, "guida.md");
    const current = await pending("guida.md");
    if (phase === "A") {
      state.old = current;
      stop();
      await first.close();
      await assert.rejects(reading);
      return;
    }
    assert.notEqual(current.id, state.old.id);
    assert.equal(await approve({ ...current, review:state.old.review }), 409);
    const second = await connect(url, config.MCP_API_KEY);
    clients.push(second);
    const empty = request(second, "vuoto.txt");
    const other = await pending("vuoto.txt");
    assert.equal(await approve(other), 204);
    assert.equal((await empty).content[0].text, "");
    assert.deepEqual((await queue()).map(r => r.id), [current.id]);
    assert.equal(await approve(current), 204);
    assert.ok((await reading).content[0].text === snapshot.documents[0][1]);
    assert.equal(await approve(current), 409);
    assert.deepEqual(await queue(), []);
    const audit = await (await api("audit_logs")).json();
    assert.doesNotMatch(JSON.stringify(audit), /guida\.md|vuoto\.txt|Ordine sintetico|lab-orders|doc-0/);
    const cancelled = request(first, "vuoto.txt");
    const disconnected = await pending("vuoto.txt");
    await first.close();
    await assert.rejects(cancelled);
    for (let n = 0; n < 100 && (await queue()).length; n++) await sleep(30);
    assert.deepEqual(await queue(), []);
    assert.equal(await approve(disconnected), 409);
    const interrupted = request(second, "guida.md");
    state.second = await pending("guida.md");
    stop();
    await second.close();
    await assert.rejects(interrupted);
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
  }
}
