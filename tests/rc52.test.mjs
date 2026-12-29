import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { reviewedCollection } from "../scripts/rc51/validate.mjs";
import { readBootstrap, installSnapshot, resolveSnapshot } from "../packages/proxy/dist/adapters/publication.js";
import { cleanRecords } from "../scripts/rc52/history.mjs";

const raw = readFileSync(new URL("../scripts/rc51/synthetic.json", import.meta.url));
const fingerprint = "0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6";
const snapshot = await reviewedCollection([raw], fingerprint);
const revision = randomUUID();
const config = { MCP_API_KEY: "client", MCP_APPROVAL_KEY: "admin", MCP_FS_REVISION: revision };
const settings = { ...config, publication: { mode: "snapshot", collection: "lab-orders", fingerprint } };
const manifest = { ...snapshot.manifest, revision };
const line = obj => JSON.stringify(obj) + "\n";
function bootstrap(...parts) {
  const stream = new PassThrough();
  const result = readBootstrap(stream);
  for (const part of parts) stream.write(Buffer.from(part));
  stream.end();
  return result;
}

test("RC5.2 mismatch and unreviewed publications stop before Docker", async () => {
  await assert.rejects(reviewedCollection([raw], "0".repeat(64)));
  const other = Buffer.from(raw.toString().replace("42", "43"));
  const out = spawnSync(process.execPath, ["scripts/rc41/run.mjs","--serve-collection","--expect",fingerprint],
    { input: other, encoding:"utf8", env:{ PATH:"" }, timeout:5000 });
  assert.equal(out.status,1);
  assert.equal(out.stdout,"");
  assert.match(out.stderr,/STOP .*validazione raccolta/);
  assert.doesNotMatch(out.stderr,/Ordine|guida|Docker|sha256/);
});

test("RC5.2 accepts demo and fragmented or combined custom frames", async () => {
  assert.deepEqual((await bootstrap(line(config))).config,config);
  const bytes = line(settings) + line(manifest);
  for (const parts of [[bytes],[...bytes]]) {
    const result = await bootstrap(...parts);
    assert.deepEqual(result.config, config);
    assert.deepEqual(result.snapshot.files,snapshot.files);
    assert.ok(Object.isFrozen(result.snapshot.files[0]));
    assert.doesNotMatch(JSON.stringify(result.snapshot),/Ordine sintetico/);
  }
});

test("RC5.2 invalid bootstrap cannot downgrade to demo or inject a path", async () => {
  for (const edit of [
    m => m.collection = "demo-v1", m => m.revision = randomUUID(),
    m => m.documents[0].sha256 = "0".repeat(64), m => m.documents[0].bytes++,
    m => m.documents[0].path = "/data", m => m.documents[0].file_id = "../x",
    m => m.documents.reverse(), m => m.documents = [],
  ]) {
    const changed = structuredClone(manifest);
    edit(changed);
    await assert.rejects(bootstrap(line(settings)+line(changed)),/Bootstrap/);
  }
  // Ordinary JSON parsing would silently keep the second key. Bootstrap must reject the frame.
  const duplicateKey = '{"MCP_API_KEY":"other",' + line(config).slice(1);
  assert.deepEqual(JSON.parse(duplicateKey), config);
  for (const frame of [line(settings),line(settings)+line(manifest)+"{}\n",
    line(config)+line(manifest),line({...config,MCP_API_KEY:"admin"}),
    duplicateKey, "a".repeat(16384),
    line(settings)+"b".repeat(32768), line({...config,unexpected:true})])
    await assert.rejects(bootstrap(frame),/Bootstrap/);
  await assert.rejects(readBootstrap(new PassThrough(),10),/Bootstrap/);
});

test("RC5.2 snapshot installation is single-use and bound to collection and revision", async () => {
  assert.throws(() => resolveSnapshot("lab-orders",revision));
  const result = await bootstrap(line(settings),line(manifest));
  installSnapshot(result.snapshot);
  assert.throws(() => installSnapshot(result.snapshot));
  assert.throws(() => resolveSnapshot("lab-orders",randomUUID()));
  assert.throws(() => resolveSnapshot("demo-v1",revision));
  assert.equal(resolveSnapshot("lab-orders",revision).files.length,2);
});

test("RC5.2 history checks both local aliases and keeps unrelated records", () => {
  const id = "a".repeat(25);
  for (const same of [true,false]) {
    const records = { default: [id+" MCP-firewall Completed","b".repeat(25)+" docker/8.2 Completed"],
      "desktop-linux": [id+" MCP-firewall Completed"] };
    const docker = args => {
      if (args[0]==="context") return args[1]==="show" ? "desktop-linux" : "unix:///docker.sock";
      if (args.includes("info")) return same || args[0]==="info" ? "engine" : "other";
      const [,context,,,action] = args;
      assert.equal(context,args.at(-1));
      if (action==="ls") return records[context].join("\n");
      assert.deepEqual(args.slice(4,-2),["rm",id]);
      records[context].shift();
      return "";
    };
    assert.equal(cleanRecords(docker,[[id,"MCP-firewall"]],true),1);
    assert.equal(records.default.length,same ? 1 : 2);
    assert.match(records.default.at(-1),/docker\/8.2/);
    assert.equal(records["desktop-linux"].length,0);
  }
});

test("RC5.2 writes only generated names and refuses changed, linked or unexpected files", async t => {
  const fs = await import("node:fs");
  const crypto = await import("node:crypto");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { publish, verifyVolume, seed, probe } = await import("../scripts/rc52/volume.mjs");
  const dir = fs.mkdtempSync(join(tmpdir(),"rc52-volume-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const texts = snapshot.documents.map(([,text]) => text);
  publish(fs,dir,texts);
  const verify = () => verifyVolume(fs,crypto,dir,snapshot.files);
  verify();
  assert.throws(() => publish(fs,dir,texts));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["doc-0.txt","doc-1.txt"]);
  assert.doesNotMatch(seed + probe,/Ordine sintetico|guida|lab-orders/);
  const first = join(dir,"doc-0.txt");
  const other = join(dir,"extra");
  fs.linkSync(first,other);
  assert.throws(verify);
  fs.unlinkSync(other);
  fs.unlinkSync(first);
  fs.writeFileSync(first, texts[0].replace("42","43"),{mode:0o444});
  assert.throws(verify);
  fs.unlinkSync(first);
  fs.symlinkSync("doc-1.txt",first);
  assert.throws(verify);
});

test("RC5.2 container probe accepts a final newline but rejects unsafe or incomplete mounts", async () => {
  const { runInNewContext } = await import("node:vm");
  const { createRequire } = await import("node:module");
  const { probe } = await import("../scripts/rc52/volume.mjs");
  const load = createRequire(import.meta.url);
  const root = "21 10 0:7 / / ro,relatime - overlay overlay rw";
  const data = "22 21 0:8 /volume /data ro,nosuid - ext4 /dev/vda rw";
  const check = mountinfo => {
    const fs = {
      readFileSync(path) {
        if (path === "/proc/self/mountinfo") return mountinfo;
        if (path === 0) return JSON.stringify(snapshot.files);
        return Buffer.from(snapshot.documents[snapshot.files.findIndex(f => "/data/" + f.name === path)][1]);
      },
      readdirSync: () => snapshot.files.map(f => f.name),
      lstatSync: path => ({ isFile: () => true, nlink: 1, mode: 0o444, size: fs.readFileSync(path).length }),
    };
    runInNewContext(probe, { process: { getuid: () => 1000 },
      require: name => name === "node:fs" ? fs : load(name) }, { timeout: 1000 });
  };
  const valid = [root, data].join("\n");
  check(valid + "\n");
  check(valid);
  for (const bad of [root, data, valid.replace("ro,relatime","rw,relatime"),
    valid.replace("ro,nosuid","rw,nosuid"), valid+"\n"+data.replace("/data ","/data/sub "),
    valid+"\n"+data, valid+"\nincomplete"]) assert.throws(() => check(bad));
});
