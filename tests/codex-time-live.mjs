// Opt-in integration test. Isolated Codex home, real loopback proxy and
// pinned Python Time. No user login, model turn or persistent policy edits.
import test from "node:test";
import assert from "node:assert/strict";
import { withCodex } from "./fixtures/codex-session.mjs";
import { start, until } from "./fixtures/agent-loopback.mjs";

test("Codex CLI and MCP Time through the authenticated proxy", { timeout: 155000 }, async t => {
  const { dir, api, env: client, check } = await start(t, true, "time");
  assert.equal(check().ready, true);
  await withCodex(dir, client, "time", [], async call => {
    const read = "time__get_current_time", convert = "time__convert_time";
    const conversion = () => call(convert, { source_timezone: "UTC", target_timezone: "Asia/Tokyo", time: "12:00" });
    assert.deepEqual(await api("audit_logs"), []);
    assert.equal((await conversion()).content[0].text, "Blocked by policy.");
    for (const [tool_pattern, action] of [[read, "allow"], [convert, "ask"]])
      assert.equal(await api("policies", { tool_pattern, action, enabled: true, max_calls_per_min: 30 }), 201);
    const rome = (await call(read, { timezone: "Europe/Rome" })).structuredContent;
    assert.equal(rome.timezone, "Europe/Rome");
    assert.ok(Math.abs(Date.parse(rome.datetime) - Date.now()) < 60000);
    for (const decision of ["approved", "rejected", "timeout"]) {
      const result = conversion();
      const row = await until(async () => (await api("pending_approvals"))[0]);
      assert.equal(row.tool_name, convert);
      const route = "approvals/" + row.id + "/decide";
      if (decision !== "timeout") assert.equal(await api(route, { decision, reason: "private-fixture" }), 204);
      const reply = await result;
      if (decision === "approved") assert.match(reply.structuredContent.target.datetime, /T21:00/);
      else assert.equal(reply.content[0].text, decision === "rejected" ? "Rejected by operator." : "Approval expired.");
      assert.equal(await api(route, { decision: "approved" }), 409);
      assert.deepEqual(await api("pending_approvals"), []);
    }
    const events = await api("audit_logs");
    assert.equal(events.length, 5);
    assert.equal(events.filter(row => row.tool_name === convert && !row.is_error).length, 1);
    assert.ok(events.some(row => row.decision === "timeout" && row.latency_ms >= 89000));
    assert.doesNotMatch(JSON.stringify(events), /private-fixture/);
  });
});
