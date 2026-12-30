import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { historyRows } from "../rc54/history.mjs";
import { identity, interactiveRecovery } from "./desktop.mjs";

export function localDesktop() {
  if (process.platform !== "darwin" ||
      ["DOCKER_HOST","DOCKER_CONTEXT","DOCKER_CONFIG","BUILDX_CONFIG","BUILDX_BUILDER"].some(k => process.env[k]))
    throw Error("Usare Docker Desktop locale su macOS senza override");
}

export function docker(args, timeout=30000) {
  const r = spawnSync("docker",args,{encoding:"utf8",timeout,maxBuffer:8*1024*1024});
  if (r.error || r.status !== 0) throw Error("Comando Docker fallito: " + args.slice(0,2).join(" "));
  return r.stdout.trim();
}

function privatePath(path, directory) {
  const st = lstatSync(path);
  if (st.uid !== process.getuid() || (st.mode & 0o077) ||
      !(directory ? st.isDirectory() : st.isFile() && st.nlink === 1 && st.size < 1024))
    throw Error("Registro BuildKit non privato o non valido");
}

export function openJournal(cli, home = homedir()) {
  const builder = cli(["context","show"]);
  if (!["default","desktop-linux"].includes(builder)) throw Error("Builder non locale");
  const daemon = cli(["info","--format","{{.ID}}"]);
  if (!daemon) throw Error("Motore assente");
  const dir = join(home,".mcp-firewall-builds");
  mkdirSync(dir,{recursive:true,mode:0o700});
  privatePath(dir,true);
  const prefix = createHash("sha256").update(daemon).digest("hex")+"-";
  const path = id => join(dir,prefix+id);
  function validate(record,id) {
    if (record?.daemon !== daemon || record.builder !== builder || record.id !== id ||
        typeof id !== "string" || !/^[a-z0-9]{25}$/.test(id) ||
        typeof record.name !== "string" || !/^(MCP-firewall|rc41-[a-zA-Z0-9]{6})$/.test(record.name))
      throw Error("Ricevuta o builder non corrispondente");
  }
  const builds = new Map();
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(prefix)) continue;
    const id = file.slice(prefix.length);
    privatePath(path(id),false);
    const record = JSON.parse(readFileSync(path(id),"utf8"));
    validate(record,id);
    builds.set(id,record.name);
  }
  return {
    save(record) {
      validate(record,record.id);
      // Persist before the first sweep, including a partial two-image run.
      writeFileSync(path(record.id),JSON.stringify(record),{flag:"wx",mode:0o600,flush:true});
      builds.set(record.id,record.name);
    },
    recover(restartDesktop=false, wait) {
      if (!restartDesktop) {
        if (!builds.size) return;
        // A clean launch must not require unrelated applications to stop.
        // historyGuard still checks all views before the first build.
        const current = identity(cli);
        if (current.id !== daemon || current.current !== builder) throw Error("Origine Docker diversa");
        const views = [cli,...["desktop-linux","default"].map(context =>
          args => cli(["--context",context,...args,"--builder",context]))];
        if (!views.some(view => [...historyRows(view).keys()].some(id => builds.has(id)))) return;
      }
      const result = interactiveRecovery(cli,{daemon,builder,builds},{restartDesktop,wait});
      if (restartDesktop) return result.then(() => {
        for (const id of builds.keys()) unlinkSync(path(id));
        builds.clear();
        console.log("RC5.5.3 | verifica interattiva completata");
      });
    },
    count: () => builds.size,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const action = process.argv[2];
    if (process.argv.length !== 3 || !["--check","--recover","--restart-desktop"].includes(action))
      throw Error("Uso: node scripts/rc55/interactive.mjs --check | --recover | --restart-desktop");
    localDesktop();
    const journal = openJournal(docker);
    console.log("RC5.5.3 | ricevute locali",journal.count());
    if (action === "--check") {
      console.log(docker(["buildx","history","ls","--no-trunc"]));
    } else await journal.recover(action === "--restart-desktop");
  } catch (error) {
    console.error("RC5.5.3 STOP |",error instanceof SyntaxError ? "Registro non valido" : error.message);
    process.exitCode = 1;
  }
}
