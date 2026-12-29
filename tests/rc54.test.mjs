import test from "node:test";
import assert from "node:assert/strict";
import { historyGuard, historyRows } from "../scripts/rc54/history.mjs";
import { scenarios } from "../scripts/rc54/lifecycle.mjs";
import { spawnSync } from "node:child_process";

const id = "a".repeat(25);
const other = "b".repeat(25);
const protectedId = "c".repeat(25);
const keep = protectedId + " docker/8.2 Completed";
const build = id + " MCP-firewall Completed";
const origin = "https://github.com/Areasettantotto/MCP-firewall.git";
const ref = (key = id, builder = "desktop-linux") => ({ "buildx.build.ref":builder + "/node/" + key });

function fixture() {
  const local = [keep], alias = [keep], deleted = [];
  const f = { local, alias, deleted, engine:"one", second:"one", wait:() => {} };
  const docker = args => {
    if (args[0] === "context") return args[1] === "show" ? "desktop-linux" : "unix:///docker.sock";
    const context = args[0] === "--context" ? args[1] : null;
    if (args.includes("info")) return context === "default" ? f.second : f.engine;
    const rows = context === "default" ? alias : local;
    if (args.includes("ls")) {
      assert.ok(args.includes("--no-trunc") && !args.includes("--format"));
      const width = Math.max(15, ...rows.map(line => line.split(" ")[1].length + 3));
      return ["BUILD ID".padEnd(28) + "NAME".padEnd(width) + "STATUS      CREATED AT     DURATION",
        ...rows.map(line => {
          const [ID,Name,Status] = line.split(" ");
          return ID.padEnd(28) + Name.padEnd(width) + Status.padEnd(12) + "5 hours ago    1.0s";
        })].join("\n");
    }
    assert.ok(context);
    assert.deepEqual(args, ["--context",context,"buildx","history","rm",id,"--builder",context]);
    deleted.push(context);
    rows.splice(rows.findIndex(row => row.startsWith(id + " ")),1);
    return "";
  };
  f.guard = () => historyGuard(docker,true,ms => f.wait(ms));
  return f;
}

test("RC5.4 reads the Desktop table with a blank mirror, a spaced name and a long duration", () => {
  const table = [
    "BUILD ID                    NAME           STATUS      CREATED AT     DURATION",
    id          + "   MCP-firewall   Completed   5 hours ago    1.0s",
    other       + "                  Completed   5 hours ago    0.3s",
    protectedId + "   docker/8.2     Completed   8 months ago   2m 41s",
    "d".repeat(25) + "   other build    Running     2 minutes ago  2m",
  ].join("\r\n");
  const rows = historyRows(() => table);
  assert.deepEqual(rows.get(id), { name:"MCP-firewall",status:"Completed" });
  assert.deepEqual(rows.get(other), { name:"",status:"Completed" });
  assert.deepEqual(rows.get(protectedId), { name:"docker/8.2",status:"Completed" });
  assert.deepEqual(rows.get("d".repeat(25)), { name:"other build",status:"Running" });
  assert.throws(() => historyRows(() => table.replace("MCP-firewall   ","MCP-firewall ")));
  assert.throws(() => historyRows(() => table.replace("STATUS","NAME")));
  assert.throws(() => historyRows(() => table.replace(other,id)));
});

test("RC5.4 cleans matching refs immediately and checks both aliases again on exit", () => {
  const f = fixture();
  const guard = f.guard();
  guard.record(ref(),"MCP-firewall");
  f.local.push(build);
  assert.equal(guard.sweep(),1);
  let delayed = true;
  f.wait = () => { if (delayed) f.alias.push(build); delayed = false; };
  assert.equal(guard.sweep(true),1);
  assert.deepEqual(f.deleted,["desktop-linux","default"]);
  assert.deepEqual(f.local,[keep]);
  assert.deepEqual(f.alias,[keep]);
});

test("RC5.4 waits for a delayed completed build and skips a different engine", () => {
  const f = fixture();
  f.second = "two";
  f.alias.push(build);
  const guard = f.guard();
  guard.record(ref(),"MCP-firewall");
  f.local.push(id + " MCP-firewall Running");
  f.wait = () => { if (f.local.length === 2) f.local[1] = build; };
  assert.equal(guard.sweep(true),1);
  assert.deepEqual(f.alias,[keep,build]);
  assert.deepEqual(f.deleted,["desktop-linux"]);
});

test("RC5.4 refuses foreign metadata, protected IDs and daemon changes", () => {
  const f = fixture();
  const guard = f.guard();
  assert.throws(() => guard.record(ref(protectedId),"MCP-firewall"));
  assert.throws(() => guard.record(ref(),"docker/8.2"));
  assert.throws(() => guard.record(ref(id,"external"),"MCP-firewall"));
  guard.record(ref(),"MCP-firewall");
  f.local.push(build);
  f.engine = "new";
  assert.throws(() => guard.sweep(true));
  assert.deepEqual(f.deleted,[]);
});

test("RC5.4 never removes unverified records by name or age", () => {
  const f = fixture();
  f.local.push(build);
  assert.throws(f.guard,/precedente/);
  f.local.pop();
  f.alias.push(id+" "+origin+" Completed");
  assert.throws(f.guard,/precedente/);
  f.alias.pop();
  const guard = f.guard();
  f.local.push(other + " rc41-abcdef Completed");
  assert.throws(() => guard.sweep(true),/senza riferimento/);
  assert.deepEqual(f.deleted,[]);
});

test("RC5.4 fails closed on missing, ambiguous, wrong or unfinished builds", () => {
  for (const added of [[],[build,build],[id + " docker/8.2 Completed"],[id + " MCP-firewall Running"]]) {
    const f = fixture();
    const guard = f.guard();
    guard.record(ref(),"MCP-firewall");
    f.local.push(...added);
    assert.throws(() => guard.sweep(true));
    assert.deepEqual(f.deleted,[]);
  }
});

test("RC5.4 a blank or Git origin mirror cannot authorize rm or shift the status column", () => {
  for (const [expected, mirror] of [["MCP-firewall",origin],["MCP-firewall",""],["rc41-RO3fS9",""]]) {
    const f = fixture();
    const guard = f.guard();
    guard.record(ref(),expected);
    f.local.push(id+" "+expected+" Completed");
    f.alias.push(id+" "+mirror+" Completed");
    f.wait = () => { if (f.deleted.length) f.alias.splice(1); };
    assert.equal(guard.sweep(true),1);
    assert.deepEqual(f.deleted,["desktop-linux"]);
    assert.deepEqual(f.alias,[keep]);
    assert.deepEqual(f.local,[keep]);
  }
});

test("RC5.4 missing names alone, conflicting names and active mirrors never authorize deletion", () => {
  for (const [name,mirror] of [["","- Completed"],["MCP-firewall","docker/8.2 Completed"],
    ["MCP-firewall"," Running"],[origin,origin+" Completed"],["MCP-firewall",origin+" Running"],
    ["MCP-firewall",origin+".other Completed"],["MCP-firewall",origin.replace("Areasettantotto","other")+" Completed"],
    ["rc41-RO3fS9",origin+" Completed"]]) {
    const f = fixture();
    const guard = f.guard();
    guard.record(ref(),name.startsWith("rc41-") ? name : "MCP-firewall");
    f.local.push(id+" "+name+" Completed");
    f.alias.push(id+" "+mirror);
    assert.throws(() => guard.sweep(true));
    assert.deepEqual(f.deleted,[]);
  }
});

test("RC5.4 detects loss of pre-existing history", () => {
  const f = fixture();
  const guard = f.guard();
  f.alias.pop();
  assert.throws(() => guard.sweep(true),/preesistente/);
});

test("RC5.4 replacement fixtures change the bytes behind the same alias", async () => {
  const [a,b,demo] = await scenarios();
  assert.equal(a.snapshot.summary.collection,b.snapshot.summary.collection);
  assert.equal(a.snapshot.files[0].alias,b.snapshot.files[0].alias);
  assert.notEqual(a.snapshot.files[0].sha256,b.snapshot.files[0].sha256);
  assert.equal(demo.snapshot,undefined);
  assert.equal(a.state,demo.state);
  assert.notEqual(a.state,(await scenarios())[0].state);
});

test("RC5.4 automated lifecycle does not accept a replacement from the CLI", () => {
  const run = spawnSync(process.execPath, ["scripts/rc41/run.mjs","--verify-lifecycle","unknown"], {
    encoding:"utf8", env:{ PATH:"" }, timeout:5000,
  });
  assert.equal(run.status,1);
  assert.match(run.stderr,/Modalità non valida/);
  assert.equal(run.stdout,"");
});

for (const stage of ["export","publish"]) {
  test("RC5.4 launcher cleans up on failed " + stage, () => {
    const run = spawnSync(process.execPath, ["--import","./tests/fixtures/rc54-docker.mjs",
      "scripts/rc41/run.mjs","--verify-lifecycle"], {
      encoding:"utf8", env:{ PATH:"", TEST_FAILURE:stage }, timeout:10000,
    });
    assert.equal(run.status,1);
    assert.match(run.stderr,stage === "export" ? /STOP .*build immagine/ : /STOP .*pubblicazione documenti/);
    assert.match(run.stdout,/RC5.4 test cleanup verified/);
    assert.doesNotMatch(run.stdout + run.stderr,/Ordine sintetico|guida\.md|RC5.4 PASS|Avvio B/);
  });
}
