import { buildId, removeCompleted } from "../rc45/history.mjs";
import { requireSafe } from "../rc41/contract.mjs";

const engine = ["info", "--format", "{{.ID}}"];
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const proxyOrigin = "https://github.com/Areasettantotto/MCP-firewall.git";
const project = name => name === "MCP-firewall" || /^rc41-[A-Za-z0-9]{6}$/.test(name);

// Use the full table displayed by Buildx. The offsets come from each view's
// header: an empty NAME cell must never move STATUS into the name column.
export function historyRows(cli) {
  const [header, ...lines] = cli(["buildx","history","ls","--no-trunc"]).split(/\r?\n/);
  requireSafe(/^BUILD ID\s+NAME\s+STATUS\s+CREATED AT\s+DURATION\b/.test(header),
    "Intestazione BuildKit non riconosciuta");
  const nameAt = header.indexOf("NAME");
  const statusAt = header.indexOf("STATUS");
  const createdAt = header.indexOf("CREATED AT");
  const rows = new Map();
  for (const line of lines) {
    if (!line.trim()) continue;
    const id = line.slice(0,nameAt).trim();
    const name = line.slice(nameAt,statusAt).trim();
    const status = line.slice(statusAt,createdAt).trim();
    requireSafe(/^[a-z0-9]{25}$/.test(id) && !rows.has(id), "ID BuildKit mancante o duplicato");
    requireSafe([nameAt,statusAt,createdAt].every(offset => /\s/.test(line[offset-1] ?? "")) &&
      status.length > 0 && line.slice(createdAt).trim().length > 0, "Riga BuildKit non allineata");
    rows.set(id, { name, status });
  }
  return rows;
}

// Desktop can display the Git origin instead of the local context on another
// builder. This comparison checks a known ID only. Deletion requires a fresh
// row with the exact local name and Completed status on the issuing builder.
export function matchesBuildView(expected, observed) {
  return project(expected) && (observed === expected ||
    ["", "-", "<none>", "<unknown>"].includes(observed) ||
    (expected === "MCP-firewall" && observed === proxyOrigin));
}
export const isProjectRecord = name => project(name) || name === proxyOrigin;

export function removeVerified(cli, targets) {
  return removeCompleted(cli, targets, () =>
    [...historyRows(cli)].map(([id, row]) => [id, row.name, row.status]));
}

// Only the two local Docker Desktop aliases of the current engine can be
// mutation targets. The user's unqualified history view is checked separately.
export function historyGuard(docker, desktop = process.platform === "darwin", wait = pause) {
  const current = docker(["context", "show"]);
  const daemon = docker(engine);
  requireSafe(daemon && ["default", "desktop-linux"].includes(current), "Contesto BuildKit non supportato");
  const contexts = [current];
  if (desktop) {
    const other = current === "default" ? "desktop-linux" : "default";
    const endpoint = docker(["context", "inspect", other, "--format", "{{.Endpoints.docker.Host}}"]);
    if (endpoint.startsWith("unix://") && docker(["--context", other, ...engine]) === daemon)
      contexts.push(other);
  }
  const builders = contexts.map(context => args => {
    const cli = command => docker(["--context", context, ...command]);
    if (args[2] === "rm") requireSafe(cli(engine) === daemon, "Motore Docker cambiato");
    return cli([...args, "--builder", context]);
  });
  const targets = new Map();
  const refs = [];
  const seen = new Set();
  const views = [...builders, docker];
  const initial = views.map(historyRows);
  for (const rows of initial) for (const [id, row] of rows)
    requireSafe(!isProjectRecord(row.name), "Build precedente da controllare " + id);

  function record(metadata, name) {
    const id = buildId(metadata);
    const builder = metadata["buildx.build.ref"].split("/")[0];
    requireSafe(contexts.includes(builder) && project(name) && !targets.has(id) &&
      initial.every(rows => !rows.has(id)), "Identità BuildKit inattesa");
    targets.set(id, name);
    refs.push([metadata["buildx.build.ref"],name]);
    return {daemon, builder, id, name};
  }
  function receipt() {
    requireSafe(seen.size === targets.size && targets.size === 6, "Riferimenti BuildKit incompleti");
    return { daemon, refs };
  }
  function sweep(final = false) {
    requireSafe(docker(["context","show"]) === current && docker(engine) === daemon, "Contesto Docker cambiato");
    let stable = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (attempt) wait(Math.min(150 * attempt, 750));
      const snapshots = views.map(historyRows);
      const visible = new Set();
      const busy = new Set();
      for (const [index, rows] of snapshots.entries()) {
        for (const [id, old] of initial[index])
          requireSafe(rows.get(id)?.name === old.name, "Cronologia preesistente modificata");
        for (const [id, { name, status }] of rows) {
          if (!targets.has(id)) continue;
          requireSafe(matchesBuildView(targets.get(id), name), "Nome build cambiato");
          visible.add(id);
          if (status !== "Completed") busy.add(id);
        }
      }
      if (visible.size) {
        stable = 0;
        for (const [index, cli] of builders.entries()) {
          const completed = [...targets].filter(([id, name]) =>
            !busy.has(id) && snapshots[index].get(id)?.name === name);
          if (completed.length) {
            for (const [id] of completed) seen.add(id);
            try { removeVerified(cli, completed); }
            catch (error) {
              // BuildKit can acknowledge removal before the next list reflects it.
              if (error.message !== "Cronologia non ripulita") throw error;
            }
          }
        }
      } else if (seen.size === targets.size && ++stable >= (final ? 3 : 1)) {
        if (final) for (const rows of snapshots) for (const [id, row] of rows)
          requireSafe(!isProjectRecord(row.name), "Build senza riferimento verificato " + id);
        return seen.size;
      }
    }
    throw Error("Cronologia BuildKit non stabilizzata");
  }
  return { record, sweep, receipt, builder:current };
}
