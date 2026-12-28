import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const idPattern = /^sha256:[0-9a-f]{64}$/;
export function eligible(info, id, used, keep) {
  return idPattern.test(id) && info.Id === id && !used.has(id) && !keep.has(id)
    && Array.isArray(info.RepoTags) && info.RepoTags.length === 0
    && !info.RepoDigests?.length && info.Config.User === "1000:1000"
    && JSON.stringify(info.Config.Entrypoint) === JSON.stringify([
      "node", "/opt/filesystem/node_modules/@modelcontextprotocol/server-filesystem/dist/index.js",
      "--read-only", "/data",
    ]);
}
function reports() {
  const runs = [];
  for (const dir of [".rc41", ".rc42", ".rc43"]) {
    if (!existsSync(join(root, dir))) continue;
    for (const id of readdirSync(join(root, dir))) {
      if (!/^rc4[123]-[0-9a-f-]{36}$/.test(id)) continue;
      const path = join(root, dir, id);
      if (!existsSync(join(path, "result.json"))) continue;
      const read = name => JSON.parse(readFileSync(join(path, name + ".json"), "utf8"));
      const manifest = read("manifest");
      if (manifest.revision !== id || !read("result").cleanup || !idPattern.test(manifest.image)) continue;
      runs.push({ image: manifest.image, date: statSync(join(path, "result.json")).mtimeMs });
    }
  }
  return new Set(runs.sort((a,b) => b.date - a.date).map(row => row.image));
}
function main() {
  if (process.argv.length > 3 || ![undefined,"--apply"].includes(process.argv[2])) throw Error("Uso: cleanup.mjs [--apply]");
  const apply = process.argv[2] === "--apply";
  const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60000 }).trim();
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT ||
      !docker("context","inspect","--format","{{.Endpoints.docker.Host}}").startsWith("unix://"))
    throw Error("Serve un contesto Docker locale");
  const candidates = reports();
  const images = docker("image","ls","--no-trunc","--quiet").split("\n");
  const details = id => JSON.parse(docker("image","inspect","--format","{{json .}}",id));
  const usage = () => {
    const ids = docker("ps","-aq","--no-trunc").split("\n").filter(Boolean);
    return new Set(ids.map(id => docker("container","inspect","--format","{{.Image}}",id)));
  };
  const rows = [...candidates].filter(id => images.includes(id)).map(details);
  const keep = new Set(rows.slice(0,1).map(row => row.Id));
  const used = usage();
  console.log(apply ? "Pulizia mirata RC4" : "Anteprima RC4 senza modifiche");
  let removed = 0;
  for (const info of rows) {
    const id = info.Id;
    const ok = eligible(info, id, used, keep);
    console.log(id.slice(0,19), ok ? "candidata" : "conservata");
    if (apply && ok && eligible(details(id), id, usage(), keep)) {
      docker("image","rm","--no-prune",id);
      removed++;
    }
  }
  console.log("Immagini RC4 rimosse:", removed);
  console.log(docker("system","df"));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch { console.error("Pulizia interrotta. Verificare Docker Desktop."); process.exitCode = 1; }
}
