import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyPins } from "../scripts/rc45/pins.mjs";
import { buildId, removeCompleted } from "../scripts/rc45/history.mjs";

const read = file => readFileSync(new URL("../scripts/rc41/" + file, import.meta.url), "utf8");
const check = lock => verifyPins(read("base-image.txt").trim(), read("Dockerfile"),
  JSON.parse(read("package.json")), lock);
test("release requires reviewed base, version, registry and integrity", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(check(lock), read("base-image.txt").trim());
  for (const change of [dep => dep.version = "latest", dep => delete dep.integrity,
    dep => dep.resolved = "file:///tmp/other"]) {
    const copy = structuredClone(lock);
    change(copy.packages["node_modules/@modelcontextprotocol/server-filesystem"]);
    assert.throws(() => check(copy));
  }
  assert.throws(() => verifyPins("node:latest", read("Dockerfile"), {}, lock));
});

const id = "a".repeat(25);
const other = "b".repeat(25);
test("BuildKit refs require a full ID from build metadata", () => {
  const parse = ref => buildId({ "buildx.build.ref": ref });
  assert.equal(parse("desktop-linux/desktop-linux/" + id), id);
  for (const bad of [undefined, id, "builder/node/--all", "a/b/short"]) assert.throws(() => parse(bad));
});

test("history removal is scoped to the completed run and preserves unrelated builds", () => {
  const keep = other + " docker/8.2 Completed";
  let list = [id + " MCP-firewall Completed", keep, "c".repeat(25) + " MCP-firewall Completed"];
  const calls = [];
  function docker(args) {
    if (args[2] === "ls") return list.join("\n");
    calls.push(args);
    list = list.slice(1);
  }
  const targets = [[id, "MCP-firewall"]];
  assert.equal(removeCompleted(docker, targets), 1);
  assert.equal(removeCompleted(docker, targets), 0);
  assert.deepEqual(calls, [["buildx", "history", "rm", id]]);
  assert.equal(list[0], keep);
});

test("ambiguous, active or mismatched builds stop cleanup before deletion", () => {
  for (const line of ["docker/8.2 Completed", "MCP-firewall Running", "MCP-firewall Completed\n" + id + " MCP-firewall Completed"]) {
    const calls = [];
    assert.throws(() => removeCompleted(args => {
      calls.push(args[2]);
      return other + " rc41-abcdef Completed\n" + id + " " + line;
    }, [[other, "rc41-abcdef"], [id, "MCP-firewall"]]));
    assert.deepEqual(calls, ["ls"]);
  }
});
