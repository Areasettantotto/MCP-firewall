import { removeCompleted } from "../rc45/history.mjs";

// Desktop can expose one local engine under two context names. Only follow
// aliases backed by the same daemon. Never select targets by age or name alone.
export function cleanRecords(docker, targets, desktop = process.platform === "darwin") {
  const current = docker(["context", "show"]);
  if (!["default", "desktop-linux"].includes(current)) {
    return removeCompleted(docker, targets);
  }
  const contexts = [current];
  if (desktop) {
    const other = current === "default" ? "desktop-linux" : "default";
    try {
      const endpoint = docker(["context","inspect",other,"--format","{{.Endpoints.docker.Host}}"]);
      const engine = ["info","--format","{{.ID}}"];
      const id = docker(engine);
      if (id && endpoint.startsWith("unix://") && docker(["--context",other,...engine]) === id)
        contexts.push(other);
    } catch { console.warn("Secondo contesto Docker non verificabile", other); }
  }
  const seen = new Set();
  for (const context of contexts) {
    const cli = args => docker(["--context", context, ...args, "--builder", context]);
    const rows = cli(["buildx","history","ls","--no-trunc"]).split("\n");
    for (const [id] of targets) if (rows.some(row => row.trim().split(/\s+/)[0] === id)) seen.add(id);
    const count = removeCompleted(cli, targets);
    console.log("Cronologia Docker", context, "| rimosse", count);
  }
  return seen.size;
}
