import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "dotenv";
import { profile, projectConfig, verifyProfile } from "./profile.mjs";
import { requireSafe } from "../rc41/contract.mjs";

async function freePort() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

const probe = `const fs=require("node:fs"), assert=require("node:assert/strict");
  assert.equal(process.getuid(),10001);
  const status=fs.readFileSync("/proc/1/status","utf8");
  assert.match(status,/^NoNewPrivs:\\s+1$/m);
  assert.match(status,/^CapEff:\\s+0+$/m);
  for(const name of ["/var/run/docker.sock","/run/docker.sock","/app/.env","/data","/root/.docker"])
    assert.ok(!fs.existsSync(name));
  assert.ok(fs.readFileSync("/proc/self/mountinfo","utf8").split("\\n")
    .some(line=>line.split(" ")[4]==="/" && line.split(" ")[5].split(",").includes("ro")));`;

// Only the host launcher handles Docker. Never interpret messages from either child as commands.
export async function serve({ root, snapshot, scenario, container, revision, verify, docker, images, base, resources, step }) {
  const options = verify ? { MCP_API_KEY: randomUUID(), MCP_APPROVAL_KEY: randomUUID() }
    : parse(readFileSync(join(root, ".env")));
  const port = verify ? await freePort() : Number(options.PORT || 3001);
  requireSafe(Number.isInteger(port) && port > 0 && port <= 65535, "Porta non valida");
  const config = projectConfig(options, revision.slice(5));
  const settings = snapshot ? { ...config, publication: {
    mode: "snapshot", collection: snapshot.summary.collection, fingerprint: snapshot.summary.fingerprint,
  } } : config;
  const manifest = snapshot ? Buffer.from(JSON.stringify({
    ...snapshot.manifest, revision: config.MCP_FS_REVISION,
  }) + "\n") : undefined;
  requireSafe(!manifest || manifest.length <= 32768, "Manifest troppo grande");
  requireSafe(Buffer.byteLength(JSON.stringify(settings)) < 16384, "Configurazione troppo grande");
  const label = "mcp.firewall.run=" + revision;
  step("motore Docker 28+");
  const engine = docker(["version", "--format", "{{.Server.Version}}"]);
  requireSafe(parseInt(engine, 10) >= 28, "Docker Engine 28+ richiesto");
  console.log("Preparazione proxy isolato");
  step("build proxy");
  const image = images.build("proxy", ["--build-arg", "NODE_BASE=" + base,
    "--build-arg", "SOURCE_DATE_EPOCH=0"], root);
  const network = "mcp-" + revision;
  step("rete proxy");
  resources.network = docker(["network", "create", "--driver=bridge", "--label", label, network]);
  step("creazione proxy");
  resources.proxy = docker(profile(port, network, image, label));
  const id = resources.proxy;
  requireSafe(/^[a-f0-9]{64}$/.test(id), "ID container non valido");
  const inspect = () => JSON.parse(docker(["container", "inspect", id]))[0];
  step("profilo proxy");
  verifyProfile(inspect(), port, network, image, revision);

  step("avvio e handshake");
  const attach = target => spawn("docker", ["start", "-a", "-i", target], { stdio: "pipe" });
  const frame = Buffer.from(JSON.stringify(settings) + "\n");
  const proxy = attach(id);
  const server = attach(container);
  const ready = Promise.withResolvers();
  const verified = Promise.withResolvers();
  let joined = false;
  const fail = () => {
    const error = new Error("Avvio interrotto");
    if (manifest && !joined) verified.reject(error);
    else ready.reject(error);
  };
  const ended = once(proxy, "close");
  for (const child of [proxy, server]) {
    child.on("error", fail);
    child.once("close", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
  }
  server.stderr.resume();
  const logs = createInterface({ input: proxy.stderr });
  logs.on("line", line => {
    if (manifest && line === "Manifest MCP verificato") verified.resolve();
    if (joined && line === "Proxy MCP pronto") ready.resolve();
  });
  const timer = setTimeout(fail, 75000);
  try {
    // Bootstrap goes to the proxy alone. Only subsequent bytes are MCP traffic.
    proxy.stdin.write(frame, () => frame.fill(0));
    if (manifest) {
      step("conferma manifest");
      const deadline = setTimeout(fail, 15000);
      try {
        proxy.stdin.write(manifest);
        await verified.promise;
      } finally { clearTimeout(deadline); }
    }
    joined = true;
    proxy.stdout.pipe(server.stdin);
    server.stdout.pipe(proxy.stdin);
    await ready.promise;
    clearTimeout(timer);
    step("controlli a runtime");
    verifyProfile(inspect(), port, network, image, revision);
    docker(["exec", id, "node", "-e", probe]);
    step("health locale");
    const url = "http://127.0.0.1:" + port;
    let healthy = false;
    for (let n = 0; n < 30 && !healthy; n++) {
      healthy = (await fetch(url + "/health", { signal: AbortSignal.timeout(1000) }).catch(() => null))?.ok;
      if (!healthy) await sleep(100);
    }
    requireSafe(healthy, "Health check fallito");
    console.log("Isolamento proxy OK | UID 10001 | zero mount | accesso HTTP locale");
    if (verify) {
      step("verifica SSE");
      const { verifyFirewall } = await import("../../tests/filesystem-live.mjs");
      await verifyFirewall(url, config.MCP_API_KEY, config.MCP_APPROVAL_KEY, config.MCP_FS_REVISION, snapshot);
      if (scenario) {
        if (scenario.codex) {
          step("Codex Filesystem " + scenario.phase);
          const { verifyAgent } = await import("../../tests/codex-filesystem-live.mjs");
          await verifyAgent(scenario, url, config);
        }
        step("ciclo di vita " + scenario.phase);
        const { exercise } = await import("../../tests/lifecycle-live.mjs");
        await exercise(scenario, url, config, () => {
          verifyProfile(inspect(), port, network, image, revision);
          docker(["container", "stop", "--signal", scenario.phase === "A" ? "SIGTERM" : "SIGINT", "--timeout", "8", id]);
          requireSafe(!inspect().State.Running && inspect().State.ExitCode === 0, "Arresto proxy non pulito");
        });
      }
    } else {
      console.log("Filesystem attivo su " + url + ". Arresto con Ctrl+C.");
      const [code] = await ended;
      requireSafe(code === 0, "Proxy arrestato");
    }
    return image;
  } finally {
    clearTimeout(timer);
    frame.fill(0);
    manifest?.fill(0);
    proxy.stdin.end();
    server.stdin.end();
    for (const child of [proxy, server]) if (child.exitCode === null) child.kill("SIGTERM");
  }
}
