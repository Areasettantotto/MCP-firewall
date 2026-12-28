import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { temporaryImages } from "../scripts/rc43/images.mjs";

const ids = { filesystem: "sha256:" + "a".repeat(64), proxy: "sha256:" + "b".repeat(64) };

function fixture(options = {}) {
  const revision = "rc44-" + randomUUID();
  const records = new Map();
  const deleted = [];
  function docker(args) {
    const [command, sub, , ref] = args;
    const last = args.at(-1);
    if (command === "build") {
      const role = args.includes("mcp.firewall.role=proxy") ? "proxy" : "filesystem";
      assert.ok(args.includes("mcp.firewall.run=" + revision));
      assert.ok(args.includes("mcp.firewall.role=" + role));
      const Id = ids[role];
      records.set(Id, { Id, RepoTags: [], RepoDigests: [], Config: { Labels: {
        "mcp.firewall.run": revision, "mcp.firewall.role": role,
      } } });
      if (options.exportError) throw Error("export");
      return Id;
    }
    if (command === "ps") {
      assert.ok(args.includes("--all"));
      return last === "ancestor=" + options.used ? "stopped" : "";
    }
    assert.equal(command, "image");
    if (sub === "inspect") return JSON.stringify([records.get(last)]);
    if (sub === "ls") {
      assert.ok(args.includes("label=mcp.firewall.run=" + revision));
      return [...records.values()].filter(i => last === "label=mcp.firewall.role=" +
        i.Config.Labels["mcp.firewall.role"]).map(i => i.Id).join("\n");
    }
    assert.deepEqual(args, ["image", "rm", "--no-prune", ref]);
    assert.ok(records.has(ref));
    deleted.push(ref);
    if (!options.retain) records.delete(ref);
    return "";
  }
  const images = temporaryImages(docker, revision);
  return { records, deleted, build: role => images.build(role, [], "."), cleanup: images.cleanup };
}

test("RC4.4 removes only the two run images once, including on repeated cleanup", () => {
  const f = fixture();
  f.build("filesystem");
  f.build("proxy");
  assert.deepEqual(f.cleanup(), ["filesystem", "proxy"]);
  f.cleanup();
  assert.deepEqual(f.deleted, Object.values(ids));
});

test("RC4.4 recovers a labelled image after an interrupted export", () => {
  const f = fixture({ exportError: true });
  assert.throws(() => f.build("filesystem"), /export/);
  f.cleanup();
  assert.deepEqual(f.deleted, [ids.filesystem]);
});

test("RC4.4 refuses foreign IDs, labels, tags and digests while cleaning the other role", () => {
  for (const change of [
    i => i.Id = ids.proxy, i => i.Config.Labels["mcp.firewall.run"] = "other",
    i => i.Config.Labels["mcp.firewall.role"] = "proxy", i => delete i.Config.Labels,
    i => i.RepoTags.push("other:latest"), i => i.RepoDigests.push("other@" + ids.filesystem),
  ]) {
    const f = fixture();
    f.build("filesystem");
    f.build("proxy");
    change(f.records.get(ids.filesystem));
    assert.throws(f.cleanup, AggregateError);
    assert.deepEqual(f.deleted, [ids.proxy]);
  }
});

test("RC4.4 preserves images referenced by stopped containers", () => {
  const f = fixture({ used: ids.proxy });
  f.build("proxy");
  assert.throws(f.cleanup, AggregateError);
  assert.deepEqual(f.deleted, []);
});

test("RC4.4 rejects incomplete removal even when Docker returns success", () => {
  const f = fixture({ retain: true });
  f.build("filesystem");
  assert.throws(f.cleanup, AggregateError);
});
