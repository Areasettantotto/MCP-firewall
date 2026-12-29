// Process-local Docker double for a launcher failure before any server starts.
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import assert from "node:assert/strict";

const id = "a".repeat(25);
const image = "sha256:" + "b".repeat(64);
let label, history, volume, exported;
function docker(input) {
  const args = input[0] === "--context" ? input.slice(2) : input;
  const [cmd,sub,op] = args;
  if (cmd === "context") return sub === "show" ? "default" : "unix:///local";
  if (cmd === "info") return args.at(-1) === "{{.ID}}" ? "test" : "linux";
  if (cmd === "pull" || cmd === "ps") return "";
  if (cmd === "buildx" && sub === "history") {
    if (op === "ls") {
      const rows = [{ ID:"c".repeat(25), Name:"docker/8.2", Status:"Completed" }];
      if (history) rows.push({ ID:id, Name:history, Status:"Completed" });
      return ["BUILD ID                    NAME           STATUS      CREATED AT     DURATION",
        ...rows.map(row => row.ID.padEnd(28) + row.Name.padEnd(15) + row.Status.padEnd(12) + "5 hours ago    1.0s")
      ].join("\n");
    }
    assert.equal(op,"rm");
    assert.equal(args[3],id);
    assert.ok(history);
    history = undefined;
    return "";
  }
  if (cmd === "build") {
    label = args.find(arg => arg.startsWith("mcp.firewall.run=")).split("=")[1];
    exported = true;
    history = basename(args.at(-1));
    writeFileSync(args[args.indexOf("--metadata-file")+1],JSON.stringify({"buildx.build.ref":"default/default/"+id}));
    return process.env.TEST_FAILURE === "export" ? null : image;
  }
  const labels = {"mcp.firewall.run":label, "mcp.firewall.role":"filesystem"};
  if (cmd === "image") {
    if (sub === "ls") return exported ? image : "";
    if (sub === "inspect") return JSON.stringify([{Id:image,Config:{Labels:labels},RepoTags:[],RepoDigests:[]}]);
    assert.deepEqual(args,["image","rm","--no-prune",image]);
    exported = false;
    return "";
  }
  if (cmd === "volume") {
    if (sub === "ls") return "preserved";
    assert.equal(args.at(-1),"mcp-"+label);
    if (sub === "create") volume = true;
    else if (sub === "inspect") return JSON.stringify([{Driver:"local",Labels:labels}]);
    else { assert.equal(sub,"rm"); volume = false; }
    return "";
  }
  assert.equal(cmd,"run");
  assert.ok(volume);
  return null;
}
child.spawnSync = (command,args) => {
  assert.equal(command,"docker");
  const stdout = docker(args);
  return { status:stdout === null ? 1 : 0, stdout, stderr:"" };
};
syncBuiltinESMExports();
process.on("exit", () => {
  assert.ok(label && !history && !exported && !volume);
  if (process.env.TEST_FAILURE === "publish") assert.equal(volume,false);
  console.log("RC5.4 test cleanup verified");
});
