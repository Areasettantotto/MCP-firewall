import { requireSafe } from "../rc41/contract.mjs";

const fullId = /^sha256:[a-f0-9]{64}$/;

// Only the host launcher owns this registry. Never take IDs from a child or an old report.
export function temporaryImages(docker, revision) {
  requireSafe(/^rc(?:4[145]|52)-[a-f0-9-]{36}$/.test(revision), "Revisione non valida");
  const run = "mcp.firewall.run=" + revision;
  const pending = new Map();
  const removed = [];
  function candidates(role) {
    return docker(["image", "ls", "--all", "--quiet", "--no-trunc", "--filter", "label=" + run,
      "--filter", "label=mcp.firewall.role=" + role]).split("\n").filter(Boolean);
  }
  function inspect(ref, role) {
    const [info] = JSON.parse(docker(["image", "inspect", ref]));
    const labels = info?.Config?.Labels;
    requireSafe(fullId.test(info?.Id) && labels?.["mcp.firewall.run"] === revision &&
      labels["mcp.firewall.role"] === role, "Identità immagine inattesa");
    return info;
  }
  function build(role, args, context) {
    requireSafe(["filesystem", "proxy"].includes(role) && !pending.has(role), "Ruolo non valido");
    // Reserve the role before invoking Docker in case export succeeds but the CLI fails.
    pending.set(role, null);
    const built = docker(["build", "--quiet", "--provenance=false", "--label", run,
      "--label", "mcp.firewall.role=" + role, ...args, context], undefined, 600000);
    requireSafe(fullId.test(built), "Risposta build inattesa");
    const { Id } = inspect(built, role);
    pending.set(role, Id);
    return Id;
  }
  function cleanup() {
    const failures = [];
    for (const [role, known] of pending) {
      try {
        const ids = known ? [known] : [...new Set(candidates(role))];
        requireSafe(ids.length <= 1, "Immagini ambigue");
        if (ids.length) {
          const [id] = ids;
          requireSafe(fullId.test(id), "ID immagine non valido");
          const info = inspect(id, role);
          const empty = refs => refs === null || (Array.isArray(refs) && refs.length === 0);
          requireSafe(info.Id === id && empty(info.RepoTags) && empty(info.RepoDigests) &&
            !docker(["ps", "--all", "--quiet", "--filter", "ancestor=" + id]), "Immagine protetta");
          docker(["image", "rm", "--no-prune", id]);
          requireSafe(!candidates(role).includes(id), "Immagine ancora presente");
          removed.push(role);
        }
        pending.delete(role);
      } catch (error) {
        console.error("Pulizia immagine incompleta", role, run);
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, "Pulizia immagini incompleta");
    return [...removed];
  }
  return { build, cleanup };
}
