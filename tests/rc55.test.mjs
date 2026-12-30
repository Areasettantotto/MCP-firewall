import { openJournal } from "../scripts/rc55/interactive.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { historyGuard } from "../scripts/rc54/history.mjs";
import { desktopCheck, interactiveRecovery } from "../scripts/rc55/desktop.mjs";

const keep = "a".repeat(25);
const temporary = "b".repeat(25);
const header = "BUILD ID                    NAME           STATUS      CREATED AT     DURATION";
const row = (id,name,status,width=15) => id.padEnd(28) + name.padEnd(width) + status.padEnd(12) + "5 hours ago    1.0s";

function fixture() {
  const f = { id:"local", alias:"local", host:"unix:///example", running:false, policy:"no",
    build:keep, status:"Completed", volume:"existing", image:"base", container:"a".repeat(64),
    restarts:0, validations:0, reads:0, waits:0, elapsed:0, deleted:[], records:[] };
  function cli(input) {
    const context = input[0] === "--context" ? input[1] : "";
    const args = context ? input.slice(2) : input;
    const cmd = args.slice(0,2).join(" ");
    if (cmd === "context show") return "desktop-linux";
    if (cmd === "context inspect") return f.host;
    if (cmd === "info --format") {
      if (args.at(-1) === "{{.OperatingSystem}}") return "Docker Desktop";
      if (f.offline) throw Error("offline");
      return context === "default" ? f.alias : f.id;
    }
    if (cmd === "container ls") return args.includes("--all") ? f.container : f.running ? "running" : "";
    if (cmd === "container inspect") return f.policy;
    if (cmd === "volume ls") return f.volume;
    if (cmd === "image ls") return f.image;
    if (cmd === "image inspect") return "pinned";
    if (cmd === "buildx history") {
      if (args[2] === "rm") {
        assert.equal(context,"desktop-linux");
        assert.deepEqual(args.slice(-2),["--builder",context]);
        const ids = args.slice(3,-2);
        f.deleted.push(ids);
        if (!f.stuck) f.records = f.records.filter(([id]) => !ids.includes(id));
        return "";
      }
      assert.equal(args[2],"ls");
      if (f.restarts) f.reads++;
      f.onList?.(context);
      const width = f.records.length ? 68 : 15;
      const entries = [header.replace("NAME".padEnd(15),"NAME".padEnd(width)), row(f.build,"docker/8.2",f.status,width)];
      for (const [id,name] of f.records) {
        if (context === "desktop-linux" && f.noOwner) continue;
        const mirror = f.mirror ?? (name === "MCP-firewall" ? "https://github.com/Areasettantotto/MCP-firewall.git" : "");
        entries.push(row(id,context === "default" ? mirror : name,f.active && context === "default" ? "Running" : "Completed",width));
      }
      if (f.residual && context === "default") entries.push(row(temporary,"rc41-abc123","Completed"));
      return entries.join("\n");
    }
    assert.deepEqual(input,["desktop","restart","--timeout","180"]);
    f.restarts++;
    f.elapsed=0;
    f.onRestart?.();
    return "";
  }
  f.cli = cli;
  f.run = () => desktopCheck({
    cli, only:"docker/8.2", recover:f.recover, validate(requested) {
      f.validations++;
      f.onValidate?.();
      return requested ? f.report : undefined;
    },
    wait(ms) { f.elapsed+=ms; f.waits++; f.onWait?.(); },
  });
  return f;
}

test("RC5.5 Desktop restart is opt-in and invalid arguments never reach Docker", () => {
  for (const args of [[],["--recover-builds"],["--restart-desktop","--recover-builds","--recover-builds"],["--restart-desktop","--other"],["--restart-desktop","--expect-only",""]]) {
    const r = spawnSync(process.execPath, ["scripts/rc55/validate.mjs",...args],
      { env:{PATH:""}, encoding:"utf8",timeout:5000 });
    assert.equal(r.status,1);
    assert.match(r.stderr,/Uso/);
  }
});

test("RC5.5 one restart, transient unavailability and three checks of all history views", async () => {
  const f = fixture();
  f.onValidate = () => { f.image += "\npinned"; };
  f.onRestart = () => { f.offline = true; };
  f.onWait = () => { f.offline = false; };
  await f.run();
  assert.equal(f.validations,1);
  assert.equal(f.restarts,1);
  assert.equal(f.reads,9);
  assert.equal(f.waits,4);
});

test("RC5.5 refuses remote engines, active work and automatic restarts before validation", async () => {
  for (const change of [{host:"tcp://example"}, {alias:"different"}, {policy:"always"},
    {running:true}, {status:"Running"}, {residual:true}]) {
    const f = Object.assign(fixture(), change);
    await assert.rejects(f.run);
    assert.equal(f.restarts + f.validations,0);
  }
});

test("RC5.5 no restart on failed validation or a changed inventory", async () => {
  for (const change of [null, {running:true}, {image:"base\nunknown"}, {volume:"new"}, {status:"Running"}]) {
    const f = fixture();
    f.onValidate = () => { if (!change) throw Error("failed"); Object.assign(f,change); };
    await assert.rejects(f.run);
    assert.equal(f.restarts,0);
  }
});

test("RC5.5 detects late records on the mirror without deleting them", async () => {
  const f = fixture();
  f.onWait = () => { if (f.waits === 3) f.residual = true; };
  await assert.rejects(f.run, new RegExp(temporary));
  assert.equal(f.restarts,1);
  assert.equal(f.reads,9);
});

test("RC5.5 detects a substituted ID, lost resources, wrong daemon or unavailable Docker", async () => {
  for (const change of [{build:temporary},{container:"b".repeat(64)},{volume:"other"},{image:""},
    {id:"other"},{offline:true}]) {
    const f = fixture();
    f.onRestart = () => Object.assign(f,change);
    await assert.rejects(f.run);
    assert.equal(f.restarts,1);
  }
});

const batch = Array.from("bcdefg",(letter,i) =>
  [letter.repeat(25),i % 2 ? "MCP-firewall" : "rc41-abc12" + i]);
const reference = id => "desktop-linux/desktop-linux/" + id;

function recovery() {
  const f = fixture();
  f.recover = true;
  f.report = { daemon:f.id, refs:batch.map(([id,name])=>[reference(id),name]) };
  f.onRestart = () => { if (f.restarts === 1) f.records = batch; };
  return f;
}

test("RC5.5.1 the launcher only issues a complete receipt for fresh verified refs", () => {
  const f = recovery();
  const guard = historyGuard(f.cli,true,()=>{});
  assert.throws(()=>guard.receipt());
  for (const [id,name] of batch) guard.record({"buildx.build.ref":reference(id)},name);
  assert.throws(()=>guard.receipt());
  f.records = batch;
  assert.equal(guard.sweep(true),6);
  assert.deepEqual(guard.receipt(),f.report);
});

test("RC5.5.1 recovers the six refs once, restarts again and observes 120 seconds", async () => {
  const f = recovery();
  await f.run();
  assert.equal(f.validations,1);
  assert.equal(f.restarts,2);
  assert.deepEqual(f.deleted,[batch.map(([id])=>id)]);
  assert.equal(f.elapsed,120000);
});

test("RC5.5.1 clean restart needs no removal or second restart", async () => {
  const f = recovery();
  f.onRestart = undefined;
  await f.run();
  assert.equal(f.restarts,1);
  assert.equal(f.elapsed,120000);
  assert.deepEqual(f.deleted,[]);
});

test("RC5.5.1 a late subset is removed by full ID only", async () => {
  const f = recovery();
  f.onRestart = undefined;
  f.onWait = () => { if (f.restarts === 1 && f.elapsed === 120000) f.records=batch.slice(-2); };
  await f.run();
  assert.equal(f.restarts,2);
  assert.deepEqual(f.deleted,[batch.slice(-2).map(([id])=>id)]);
});

test("RC5.5.1 an absent, malformed, protected, duplicated or foreign ref prevents restart", async () => {
  for (const mutate of [f=>f.report=null, f=>f.report.daemon="other", f=>f.report.refs.pop(),
    f=>f.report.refs[0][0]=reference(keep), f=>f.report.refs[2]=f.report.refs[0],
    f=>f.report.refs[0][1]="docker/8.2", f=>f.report.refs[0][0]="default/node/"+temporary,
    f=>f.report.refs[0][0]=reference("short")]) {
    const f = recovery();
    mutate(f);
    await assert.rejects(f.run);
    assert.equal(f.restarts,0);
    assert.deepEqual(f.deleted,[]);
  }
});

test("RC5.5.1 ambiguous mirrors, active builds or inventory changes block the whole batch", async () => {
  for (const change of [{noOwner:true},{mirror:"docker/8.2"},{active:true},{running:true},
    {volume:"lost"},{policy:"always"},{build:"x".repeat(25)},{alias:"other"},
    {records:[...batch,["z".repeat(25),"MCP-firewall"]]},
    {records:[...batch,["z".repeat(25),"Other project"]]},
    {records:[[temporary,"rc41-xxxxxx"]]}]) {
    const f = recovery();
    f.onRestart = () => Object.assign(f,{records:batch},change);
    await assert.rejects(f.run);
    assert.deepEqual(f.deleted,[]);
    assert.equal(f.restarts,1);
  }
});

test("RC5.5.1 rechecks the protected ID immediately before deletion", async () => {
  const f = recovery();
  f.onList = () => { if (f.reads === 8) f.build="z".repeat(25); };
  await assert.rejects(f.run,/Cronologia/);
  assert.deepEqual(f.deleted,[]);
});

test("RC5.5.1 never retries removal or restarts a third time if records return", async () => {
  for (const stuck of [false,true]) {
    const f = recovery();
    f.stuck=stuck;
    f.onRestart = () => { f.records=batch; };
    await assert.rejects(f.run,/Cronologia|Build del progetto/);
    assert.equal(f.deleted.length,1);
    assert.equal(f.restarts,stuck ? 1 : 2);
  }
});

test("RC5.5.1 only the lifecycle command receives the private build pipe", t => {
  const dir=mkdtempSync(join(tmpdir(),"rc551-check-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  // Exercise the real validation shells with stand-ins for every external job.
  const stub = `#!/bin/bash
set -eu
if [[ "$*" == "scripts/rc41/run.mjs --verify-lifecycle --report-builds" ]]; then
  "$REAL_NODE" -e 'const fs=require("node:fs");const fd=fs.fstatSync(3);if (!fd.isSocket() && !fd.isFIFO()) process.exit(1);fs.writeFileSync(3,"private-test")'
  echo 'RC5.4 PASS'
  echo 'RC4.5 PASS'
  exit 0
fi
if [[ -w /dev/fd/3 ]]; then exit 91; fi
if [[ "$FAIL_AUDIT" == 1 && "$1" == audit ]]; then exit 1; fi
if [[ "$*" == "scripts/rc41/run.mjs --verify-lifecycle" ]]; then
  echo 'RC5.4 PASS'
  echo 'RC4.5 PASS'
fi
echo '# pass 1'
`;
  for (const command of ["node","npm","docker"]) writeFileSync(join(dir,command),stub,{mode:0o700});
  for (const [report,fail] of [[false,false],[true,false],[true,true]]) {
    const result = spawnSync("bash",["scripts/validate-rc54.sh",...(report ? ["--report-builds"] : [])],
      {env:{PATH:dir+":/usr/bin:/bin",TMPDIR:dir,REAL_NODE:process.execPath,FAIL_AUDIT:fail ? "1" : "0"},
        stdio:["ignore","pipe","pipe",report ? "pipe" : "ignore"],encoding:"utf8",timeout:10000});
    assert.equal(result.status,fail ? 1 : 0,result.stdout+result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr,/private-test/);
    if (report) assert.equal(result.output[3],fail ? "" : "private-test");
  }
});



function privateHome(t) {
  const home=mkdtempSync(join(tmpdir(),"rc553-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  return home;
}

test("RC5.5.3 interactive receipts survive exit, partial builds and blank mirror names", t=>{
  const home=privateHome(t);
  const f=fixture();
  const guard=historyGuard(f.cli,true,()=>{});
  const journal=openJournal(f.cli,home);
  for (const [id,name] of batch.slice(0,3)) journal.save(guard.record({"buildx.build.ref":reference(id)},name));
  f.records=batch.slice(0,3);
  assert.equal(guard.sweep(true),3);
  f.deleted=[];
  f.mirror="";
  f.records=batch.slice(1,3);
  openJournal(f.cli,home).recover();
  openJournal(f.cli,home).recover();
  assert.deepEqual(f.deleted,[batch.slice(1,3).map(([id])=>id)]);
  assert.equal(f.restarts,0);
  assert.equal(openJournal(f.cli,home).count(),3);
});

test("RC5.5.3 refuses unknown IDs, conflicting names, busy builds and changed daemon", t=>{
  for (const change of [{records:batch},{mirror:"docker/8.2"},{active:true},{noOwner:true},
    {id:"other",alias:"other"},{running:true},{records:[[temporary,"docker/8.2"]]}]) {
    const f=fixture();
    const [id,name]=batch[0];
    const journal=openJournal(f.cli,privateHome(t));
    journal.save({daemon:f.id,builder:"desktop-linux",id,name});
    Object.assign(f,{records:[batch[0]]},change);
    assert.throws(()=>journal.recover());
    assert.deepEqual(f.deleted,[]);
  }
});

test("RC5.5.3 private ledger rejects symlinks, invalid records and duplicate writes", t=>{
  const home=privateHome(t);
  const f=fixture();
  const journal=openJournal(f.cli,home);
  const record={daemon:f.id,builder:"desktop-linux",id:temporary,name:"MCP-firewall"};
  for(const delta of [{name:"docker/8.2"},{id:"../tmp"},{builder:"default"},{daemon:"other"}])
    assert.throws(()=>journal.save({...record,...delta}));
  journal.save(record);
  assert.throws(()=>journal.save(record));
  const folder=join(home,".mcp-firewall-builds");
  const file=join(folder,readdirSync(folder)[0]);
  rmSync(file);
  symlinkSync("absent",file);
  assert.throws(()=>openJournal(f.cli,home));
  assert.deepEqual(f.deleted,[]);
});

test("RC5.5.3 prior six and delayed subset after restart, then 120 seconds read-only", async ()=>{
  const f=fixture();
  f.records=batch;
  f.mirror="";
  f.onRestart=()=>{ if(f.restarts===1) f.records=batch.slice(-2); };
  await interactiveRecovery(f.cli,{daemon:f.id,builder:"desktop-linux",builds:new Map(batch)},{
    only:"docker/8.2",protectedId:keep,restartDesktop:true,wait:ms=>{f.elapsed+=ms;},
  });
  assert.deepEqual(f.deleted,[batch.map(([id])=>id),batch.slice(-2).map(([id])=>id)]);
  assert.equal(f.elapsed,120000);
  assert.equal(f.restarts,2);
});

test("RC5.5.3 protected ID and volume changes stop removal", ()=>{
  for(const altered of [true,false]){
    const f=fixture();
    f.records=batch;
    let reads=0;
    f.onList=()=>{ if(++reads===4) f.volume="changed"; };
    assert.throws(()=>interactiveRecovery(f.cli,{daemon:f.id,builder:"desktop-linux",builds:new Map(batch)},
      {only:"docker/8.2",protectedId:altered ? temporary : keep}));
    assert.deepEqual(f.deleted,[]);
  }
});

test("RC6.5 two Codex runs retain twelve full refs across a restart and clear verified receipts", async t => {
  const home = privateHome(t);
  const f = fixture();
  const second = batch.map(([id,name]) => ["h" + id.slice(1), name]);
  for (const run of [batch, second]) {
    const guard = historyGuard(f.cli,true,()=>{});
    const journal = openJournal(f.cli, home);
    journal.recover();
    const before = journal.count();
    for (const [id,name] of run) {
      journal.save(guard.record({"buildx.build.ref":reference(id)},name));
      f.records = [[id,name]];
      guard.sweep();
    }
    assert.equal(guard.sweep(true),6);
    assert.equal(journal.count(),before + 6);
  }
  assert.equal(f.restarts,0);
  f.deleted=[];
  const both = [...batch,...second];
  f.onRestart=()=>{ if (f.restarts===1) f.records=both; };
  const journal = openJournal(f.cli,home);
  assert.equal(journal.count(),12);
  await journal.recover(true, ms=>{ f.elapsed+=ms; });
  assert.equal(f.restarts,2);
  assert.equal(f.elapsed,120000);
  assert.equal(f.deleted.length,1);
  assert.deepEqual(new Set(f.deleted[0]),new Set(both.map(([id])=>id)));
  assert.equal(journal.count(),0);
  assert.equal(openJournal(f.cli,home).count(),0);
});

test("RC6.5 failed restart verification retains receipts for later inspection", async t => {
  const home = privateHome(t), f=fixture();
  const [id,name]=batch[0];
  const journal=openJournal(f.cli,home);
  journal.save({daemon:f.id,builder:"desktop-linux",id,name});
  f.onRestart=()=>{ f.volume="changed"; };
  await assert.rejects(journal.recover(true,()=>{}), /volumi/);
  assert.equal(openJournal(f.cli,home).count(),1);
  assert.deepEqual(f.deleted,[]);
});
