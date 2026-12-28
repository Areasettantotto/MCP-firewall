import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, copyFileSync, mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fixtures, digest, prepare, requireSafe, verifyMcp } from "./contract.mjs";
import { buildId, removeCompleted } from "../rc45/history.mjs";
import { readPins } from "../rc45/pins.mjs";
import { temporaryImages } from "../rc43/images.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const cleanHistory = process.argv[2] === "--verify-clean";
const mode = cleanHistory ? "--verify-firewall" : process.argv[2];
requireSafe(process.argv.length <= 3 && [undefined, "--verify-firewall", "--serve-firewall"].includes(mode),
  "Modalità non valida");
const revision = (mode ? "rc45-" : "rc41-") + randomUUID();
const volume = "mcp-" + revision;
const label = "mcp.firewall.run=" + revision;
const files = prepare(fixtures);
const limits = ["--pull=never", "--network=none", "--read-only", "--cap-drop=ALL",
  "--security-opt=no-new-privileges:true", "--memory=256m", "--cpus=1", "--pids-limit=64",
  "--log-driver=none", "--label", label];
const mount = "type=volume,source=" + volume + ",target=/data,volume-nocopy";
const state = join(root, mode ? ".rc45" : ".rc41", revision);
process.umask(0o077);
let stage = "Docker Desktop";
const builds = [];
let warnings = 0;
function imageDocker(args, input, timeout) {
  if (!cleanHistory || args[0] !== "build") return docker(args, input, timeout);
  const dir = mkdtempSync(join(tmpdir(), "mcp-metadata-"));
  try {
    const file = join(dir, "build.json");
    const image = docker(["build", "--metadata-file", file, ...args.slice(1)], input, timeout);
    const metadata = JSON.parse(readFileSync(file, "utf8"));
    const id = buildId(metadata);
    const notices = metadata["buildx.build.warnings"] ?? [];
    requireSafe(Array.isArray(notices), "Avvisi BuildKit inattesi");
    warnings += notices.length;
    builds.push([id, basename(args.at(-1))]);
    return image;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const images = temporaryImages(imageDocker, revision);
const resources = {};
let container, ownVolume = false, context;
function docker(args, input, timeout = 30000) {
  const env = cleanHistory && args[0] === "build"
    ? { ...process.env, BUILDX_METADATA_WARNINGS: "1" } : process.env;
  const r = spawnSync("docker", args, { input, env, encoding: "utf8", timeout, maxBuffer: 8 * 1024 * 1024 });
  if (r.error || r.status !== 0) {
    if (r.stderr) console.error(r.stderr.slice(-1400));
    throw new Error("Docker non disponibile o comando fallito");
  }
  return r.stdout.trim();
}
function inspect(id) {
  return JSON.parse(docker(["container", "inspect", id]))[0];
}
function cleanup() {
  const errors = [];
  let removed;
  for (const action of [
    removeProxy, removeNetwork, removeServer, removeVolume,
    () => { if (context) rmSync(context, { recursive: true, force: true }); },
    () => { removed = images.cleanup(); },
  ]) {
    try { action(); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, "Pulizia Docker incompleta");
  return removed;
}
function removeProxy() {
  if (resources.proxy) {
    requireSafe(inspect(resources.proxy).Config.Labels["mcp.firewall.run"] === revision, "Proxy inatteso");
    docker(["container", "rm", "-f", resources.proxy]);
    delete resources.proxy;
  }
}
function removeNetwork() {
  if (resources.network) {
    const network = JSON.parse(docker(["network", "inspect", resources.network]))[0];
    requireSafe(network.Labels["mcp.firewall.run"] === revision, "Rete inattesa");
    docker(["network", "rm", resources.network]);
    delete resources.network;
  }
}
function removeServer() {
  if (container) {
    const id = container;
    requireSafe(inspect(id).Config.Labels["mcp.firewall.run"] === revision, "Server inatteso");
    docker(["container", "rm", "-f", id]);
    container = undefined;
  }
}
function removeVolume() {
  if (ownVolume) {
    const v = JSON.parse(docker(["volume", "inspect", volume]))[0];
    requireSafe(v.Labels["mcp.firewall.run"] === revision, "Volume inatteso");
    docker(["volume", "rm", volume]);
    ownVolume = false;
  }
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  try { cleanup(); } finally { process.exit(1); }
});

function build() {
  stage = "immagine base Node 24";
  const base = readPins(here);
  const lock = join(here, "package-lock.json");
  docker(["pull", base], undefined, 300000);
  stage = "build immagine isolata";
  context = mkdtempSync(join(tmpdir(), "rc41-"));
  for (const file of ["Dockerfile", "package.json", "package-lock.json"])
    copyFileSync(join(here, file), join(context, file));
  const image = images.build("filesystem", ["--build-arg", "SOURCE_DATE_EPOCH=0",
    "--build-arg", "BASE=" + base], context);
  return { image, base, lockSha256: digest(readFileSync(lock)) };
}

function volumeNames() {
  return new Set(docker(["volume", "ls", "--quiet"]).split("\n").filter(Boolean));
}

async function run() {
  requireSafe(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT &&
    docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).startsWith("unix://"),
    "Usare un contesto Docker locale predefinito");
  requireSafe(docker(["info", "--format", "{{.OSType}}"]) === "linux", "Avviare Docker con container Linux");
  const before = volumeNames();
  requireSafe(!before.has(volume), "Volume già esistente");
  function finish(expected) {
    stage = "pulizia Docker";
    const removed = cleanup();
    const after = volumeNames();
    requireSafe(!after.has(volume) && [...before].every(name => after.has(name)),
      "Verifica volumi fallita");
    requireSafe(removed.length === expected, "Numero immagini rimosse inatteso");
    return { cleanup: true, removedImages: removed, preservedVolumes: before.size };
  }
  console.log("Risorse temporanee:", label);
  console.log("1/4 Docker locale OK. Preparazione server ufficiale 2.6.0...");
  const buildInfo = build();
  const { image } = buildInfo;
  stage = "pubblicazione documenti sintetici";
  console.log("2/4 Immagine", image);
  docker(["volume", "create", "--driver=local", "--label", label, volume]);
  const v = JSON.parse(docker(["volume", "inspect", volume]))[0];
  requireSafe(v.Driver === "local" && !Object.keys(v.Options ?? {}).length &&
    v.Labels["mcp.firewall.run"] === revision, "Volume inatteso");
  ownVolume = true;
  // Only this short-lived publisher can write, using the base image without MCP installed.
  const seed = `const fs=require('node:fs');
    if(fs.readdirSync('/data').length)process.exit(1);
    JSON.parse(fs.readFileSync(0,'utf8')).forEach(([,text],i)=>
      fs.writeFileSync('/data/doc-'+i+'.txt',text,{flag:'wx',mode:0o444}));`;
  docker(["run", "--rm", "-i", ...limits, "--user=0:0", "--mount", mount,
    "--entrypoint=node", buildInfo.base, "-e", seed], JSON.stringify(fixtures));
  stage = "verifica isolamento";
  container = docker(["create", "-i", ...limits, "--user=1000:1000",
    "--mount", mount + ",readonly", image]);
  requireSafe(/^[a-f0-9]{64}$/.test(container), "ID container inatteso");
  const { Config: cfg, HostConfig: host, Mounts: mounts, Image } = inspect(container);
  requireSafe(Image === image && cfg.User === "1000:1000" && !cfg.Tty && cfg.OpenStdin &&
    cfg.Entrypoint.slice(-2).join(" ") === "--read-only /data" &&
    cfg.Labels?.["mcp.firewall.run"] === revision && cfg.Labels["mcp.firewall.role"] === "filesystem" &&
    host.LogConfig?.Type === "none" && !host.Devices?.length && !host.DeviceRequests?.length &&
    !host.Binds?.length && !host.VolumesFrom?.length && !host.PidMode && !host.PublishAllPorts &&
    !host.Privileged && host.ReadonlyRootfs && host.NetworkMode === "none" &&
    host.CapDrop.includes("ALL") && !host.CapAdd?.length &&
    host.SecurityOpt.some(s => /^no-new-privileges([:=]true)?$/.test(s)) &&
    host.PidsLimit === 64 && host.Memory === 268435456 && host.NanoCpus === 1000000000 &&
    !Object.keys(host.PortBindings ?? {}).length && mounts.length === 1 &&
    mounts[0].Type === "volume" && mounts[0].Name === volume && mounts[0].Destination === "/data" &&
    mounts[0].RW === false && cfg.Env.every(s => /^(PATH|NODE_VERSION|YARN_VERSION|HOME|LANG)=/.test(s)),
    "Profilo Docker non conforme");
  // Check real mount flags and file types in the same profile before MCP starts.
  const probe = String.raw`const fs=require("node:fs"), assert=require("node:assert/strict");
    assert.equal(process.getuid(),1000);
    const mounts=fs.readFileSync("/proc/self/mountinfo","utf8").split("\n").map(line=>line.split(" "));
    for(const dir of ["/","/data"]){
      const row=mounts.find(r=>r[4]===dir);
      assert.ok(row && row[5].split(",").includes("ro"));
    }
    const names=JSON.parse(fs.readFileSync(0,"utf8"));
    assert.deepEqual(fs.readdirSync("/data").sort(),names.sort());
    for(const name of names){
      const st=fs.lstatSync("/data/"+name);
      assert.ok(st.isFile() && st.nlink===1 && st.size<=65536);
    }`;
  docker(["run","--rm","-i",...limits,"--user=1000:1000","--mount",mount+",readonly",
    "--entrypoint=node",image,"-e",probe], JSON.stringify(files.map(file=>file.name)));
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const save = (name, data) => writeFileSync(join(state, name), JSON.stringify(data, null, 2) + "\n",
    { flag: "wx", mode: 0o400 });
  save("manifest.json", { revision, volume, files, ...buildInfo });
  console.log("3/4 Volume e root in sola lettura, UID 1000, rete disabilitata.");
  if (mode) {
    stage = "proxy Filesystem RC4.5";
    const { serve } = await import("../rc43/launch.mjs");
    const verify = mode === "--verify-firewall";
    const proxyImage = await serve({ root, container, revision, verify, docker, images, base: buildInfo.base, resources,
      step: name => { stage = name; } });
    const report = finish(2);
    if (verify) {
      if (cleanHistory) {
        stage = "cronologia BuildKit";
        requireSafe(builds.length === 2 && new Set(builds.map(([id]) => id)).size === 2,
          "Riferimenti build incompleti");
        console.log("RC4.5 BUILD | avvisi BuildKit", warnings);
        requireSafe(warnings === 0, "Verificare gli avvisi nella cronologia Docker");
        const removed = removeCompleted(docker, builds);
        requireSafe(removed === 2, "Cronologia non verificata");
        console.log("RC4.5 BUILD | rimosse", removed + "/2");
      }
      save("result.json", { revision, proxyImage, isolated: true, firewall: true, ...report });
      console.log("RC4.5 PASS | SSE, policy, approvazioni, audit | immagini rimosse",
        report.removedImages.length + "/2 | volumi preesistenti verificati", report.preservedVolumes, "|", revision);
    }
    return;
  }
  stage = "handshake e letture MCP";
  const transport = new StdioClientTransport({
    command: "docker", args: ["start", "-a", "-i", container], stderr: "ignore", maxBufferSize: 524288,
  });
  let protocol;
  transport.setProtocolVersion = version => { protocol = version; };
  const count = await verifyMcp(transport, files);
  requireSafe(protocol, "Protocollo non negoziato");
  const report = finish(1);
  save("result.json", { protocol, catalogSize: count, verifiedFiles: files.length, ...report });
  console.log("4/4 MCP", protocol, "| Catalogo", count, "| Documenti verificati", files.length);
  console.log("RC4.1 PASS | Container, volume e immagine rimossi |", revision);
}
try {
  await run();
} catch (err) {
  console.error(mode ? "RC4.5 STOP |" : "RC4.1 STOP |", stage, "|",
    mode ? err.name : err.message.slice(0, 240));
  process.exitCode = 1;
} finally {
  try { cleanup(); } catch {
    console.error("Controllare le risorse Docker con etichetta", label);
    process.exitCode = 1;
  }
}
