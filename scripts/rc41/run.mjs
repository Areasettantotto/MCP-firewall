import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { fstatSync, readFileSync, writeFileSync, copyFileSync, mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fixtures, digest, prepare, requireSafe, verifyMcp } from "./contract.mjs";
import { reviewedCollection } from "../rc51/validate.mjs";
import { seed, probe } from "../rc52/volume.mjs";
import { historyGuard } from "../rc54/history.mjs";
import { readPins } from "../rc45/pins.mjs";
import { temporaryImages } from "../rc43/images.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
async function launch(command, scenario, batch = {}) {
  const custom = command === "--serve-collection" || command === "--verify-collection";
  const cleanHistory = custom || command === "--verify-clean" || command === "--verify-firewall" || process.platform === "darwin";
  const mode = command === "--verify-clean" || command === "--verify-collection" ? "--verify-firewall" : command;
  const release = custom ? "RC5.2" : mode ? "RC4.5" : "RC4.1";
  const revision = (custom ? "rc52-" : mode ? "rc45-" : "rc41-") + randomUUID();
  const volume = "mcp-" + revision;
  const label = "mcp.firewall.run=" + revision;

  const limits = ["--pull=never", "--network=none", "--read-only", "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true", "--memory=256m", "--cpus=1", "--pids-limit=64",
    "--log-driver=none", "--label", label];
  const mount = "type=volume,source=" + volume + ",target=/data,volume-nocopy";
  const state = join(root, custom ? ".rc52" : mode ? ".rc45" : ".rc41", revision);
  process.umask(0o077);
  let stage = "Docker Desktop";
  let history, journal = batch.journal;
  const previous = batch.count ?? 0;
  let warnings = 0;
  let cleaned = 0;
  function cleanupHistory() {
    if (!history) return;
    batch.count = history.sweep(true);
    cleaned = batch.count - previous;
    console.log(release, "BUILD | rimosse", cleaned + "/" + builds);
    history = undefined;
  }
  let builds = 0;
  function imageDocker(args, input, timeout) {
    if (!cleanHistory || args[0] !== "build") return docker(args, input, timeout);
    const dir = mkdtempSync(join(tmpdir(), "mcp-metadata-"));
    try {
      const file = join(dir, "build.json");
      let image;
      try {
        image = docker(["build", "--builder", history.builder, "--metadata-file", file, ...args.slice(1)], input, timeout);
      } finally {
        // A CLI error may follow a successful export. Keep the ref for cleanup.
        const metadata = JSON.parse(readFileSync(file, "utf8"));
        const record = history.record(metadata, basename(args.at(-1)));
        journal?.save(record);
        builds++;
        const notices = metadata["buildx.build.warnings"] ?? [];
        requireSafe(Array.isArray(notices), "Avvisi BuildKit inattesi");
        warnings += notices.length;
      }
      history.sweep();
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
      if (!custom && r.stderr) console.error(r.stderr.slice(-1400));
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
      cleanupHistory,
    ]) {
      try { action(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Pulizia Docker incompleta");
    return removed;
  }
  function removeProxy() {
    if (resources.proxy) {
      requireSafe(inspect(resources.proxy).Config.Labels["mcp.firewall.run"] === revision, "Proxy inatteso");
      if (inspect(resources.proxy).State.Running)
        docker(["container", "stop", "--timeout", "8", resources.proxy]);
      docker(["container", "rm", resources.proxy]);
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
  const signals = ["SIGINT", "SIGTERM"];
  function interrupt() {
    try { cleanup(); } catch { console.error("Pulizia interrotta", label); }
    process.exit(1);
  }
  for (const signal of signals) process.once(signal, interrupt);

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
    stage = "validazione raccolta";
    if (!scenario) requireSafe(custom ? process.argv.length === 5 && process.argv[3] === "--expect" && !process.stdin.isTTY :
      process.argv.length <= 3 && [undefined, "--verify-firewall", "--serve-firewall"].includes(mode),
      "Modalità non valida");
    const snapshot = scenario ? scenario.snapshot : custom ? await reviewedCollection(process.stdin, process.argv[4]) : undefined;
    if (!scenario && command === "--verify-collection")
      requireSafe(snapshot.summary.fingerprint === "0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6",
        "La verifica automatica accetta solo la raccolta di test");
    const files = snapshot?.files ?? prepare(fixtures);
    stage = "Docker Desktop";
    requireSafe(!cleanHistory || !process.env.BUILDX_BUILDER, "Builder esterno non consentito");
    requireSafe(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT &&
      docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).startsWith("unix://"),
      "Usare un contesto Docker locale predefinito");
    requireSafe(docker(["info", "--format", "{{.OSType}}"]) === "linux", "Avviare Docker con container Linux");
    if (cleanHistory) {
      stage = "cronologia BuildKit iniziale";
      if (process.platform === "darwin" && ["--serve-firewall","--serve-collection"].includes(mode)) {
        const { openJournal, localDesktop } = await import("../rc55/interactive.mjs");
        localDesktop();
        journal = openJournal(args => docker(args));
        journal.recover();
      }
      // Retain refs across the three phases in memory, never load a past report.
      batch.history ??= historyGuard(docker);
      history = batch.history;
      if (previous) history.sweep(true);
    }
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
    docker(["run", "--rm", "-i", ...limits, "--user=0:0", "--mount", mount,
      "--entrypoint=node", buildInfo.base, "-e", seed], JSON.stringify((snapshot?.documents ?? fixtures).map(([, text]) => text)));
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
    docker(["run","--rm","-i",...limits,"--user=1000:1000","--mount",mount+",readonly",
      "--entrypoint=node",image,"-e",probe], JSON.stringify(files.map(({name,bytes,sha256})=>({name,bytes,sha256}))));
    mkdirSync(state, { recursive: true, mode: 0o700 });
    const save = (name, data) => writeFileSync(join(state, name), JSON.stringify(data, null, 2) + "\n",
      { flag: "wx", mode: 0o400 });
    if (!custom) save("manifest.json", { revision, volume, files, ...buildInfo });
    console.log("3/4 Volume e root in sola lettura, UID 1000, rete disabilitata.");
    if (mode) {
      stage = "proxy Filesystem";
      const { serve } = await import("../rc43/launch.mjs");
      const verify = mode === "--verify-firewall";
      const proxyImage = await serve({ root, snapshot, scenario, container, revision, verify, docker, images, base: buildInfo.base, resources,
        step: name => { stage = name; } });
      const report = finish(2);
      if (verify) {
        if (cleanHistory) {
          stage = "cronologia BuildKit";
          console.log(release, "BUILD | avvisi BuildKit", warnings);
          requireSafe(cleaned === 2 && warnings === 0, "Verificare BuildKit");
        }
        save("result.json", { revision, proxyImage, isolated: true, firewall: true,
          verifiedFiles: files.length, removedBuilds: cleaned, warnings, ...report });
        console.log(release, "PASS | SSE, policy, approvazioni, audit | immagini rimosse",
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
    console.error(release, "STOP |", stage, "|",
      mode ? err.name : err.message.slice(0, 240));
    if (stage === "cronologia BuildKit iniziale" && mode?.startsWith("--serve-"))
      console.error("Controllare la cronologia con node scripts/rc55/interactive.mjs --check");
    if (/^Build (precedente da controllare|senza riferimento verificato) [a-z0-9]{25}$/.test(err.message)) console.error(err.message);
    process.exitCode = 1;
  } finally {
    for (const signal of signals) process.off(signal, interrupt);
    try { cleanup(); } catch {
      console.error("Controllare le risorse Docker con etichetta", label);
      process.exitCode = 1;
    }
  }
}

if (process.argv[2] === "--verify-lifecycle") {
  const report = process.argv.length === 4 && process.argv[3] === "--report-builds";
  const codex = process.argv.length === 4 && process.argv[3] === "--codex";
  requireSafe(process.argv.length === 3 || report || codex, "Modalità non valida");
  const batch = {};
  let verifyInventory;
  if (codex) {
    // Refuse missing local prerequisites before the first Docker operation.
    const { executable, environment } = await import("../../packages/agent-bridge/dist/launcher.js");
    executable(environment(process.env));
    await import("../../tests/codex-filesystem-live.mjs");
    const { preserveInventory } = await import("../rc63/inventory.mjs");
    const { docker, localDesktop, openJournal } = await import("../rc55/interactive.mjs");
    if (process.platform === "darwin") {
      // Retain full host refs even on interruption, before each immediate sweep.
      localDesktop();
      batch.journal = openJournal(docker);
      batch.journal.recover();
      batch.previousReceipts = batch.journal.count();
    }
    verifyInventory = preserveInventory(docker);
  }
  if (report) {
    const channel = fstatSync(3);
    requireSafe(channel.isSocket() || channel.isFIFO(), "Canale privato di validazione richiesto");
  }
  const { scenarios } = await import("../rc54/lifecycle.mjs");
  for (const scenario of await scenarios()) {
    scenario.codex = codex;
    console.log("RC5.4 | Avvio", scenario.phase);
    await launch(scenario.snapshot ? "--verify-collection" : "--verify-clean", scenario, batch);
    if (process.exitCode) break;
  }
  if (!process.exitCode) {
    requireSafe(batch.history.sweep(true) === 6, "Cronologia finale non verificata");
    // Private pipe to the operator's release check, never stdout or a saved report.
    if (report) writeFileSync(3, JSON.stringify(batch.history.receipt()));
    console.log("RC5.4 PASS | A → B → demo | revisioni, sessioni e cronologia verificate | build rimosse 6/6");
    if (verifyInventory) {
      const inventory = verifyInventory();
      if (batch.journal) {
        const { docker, openJournal } = await import("../rc55/interactive.mjs");
        const saved = openJournal(docker);
        requireSafe(batch.journal.count() === batch.previousReceipts + 6 &&
          saved.count() === batch.journal.count(), "Ricevute Codex incomplete");
        console.log("RC6.5 | Ricevute BuildKit locali aggiunte 6 | totali", batch.journal.count());
      }
      console.log("RC6.3 PASS | Codex Filesystem | A → B → demo | volumi preservati", inventory.volumes,
        "| build preesistenti preservate", inventory.builds, "| container e immagini verificati");
    }
  }
} else await launch(process.argv[2]);
