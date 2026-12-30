import { fileURLToPath } from "node:url";
import { requireSafe } from "../rc41/contract.mjs";
import { readPins } from "../rc45/pins.mjs";
import { historyRows } from "../rc54/history.mjs";

// Read-only check around the existing scoped launcher. Never use an inventory
// difference as permission to delete or recover any Docker resource.
export function preserveInventory(cli) {
  requireSafe(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT &&
    cli(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).startsWith("unix://"),
    "Usare un motore Docker locale");
  const base = readPins(fileURLToPath(new URL("../rc41/", import.meta.url)));
  const ids = args => new Set(cli(args).split(/\r?\n/).filter(Boolean));
  const snapshot = () => ({
    engine: cli(["info", "--format", "{{.ID}}"]),
    history: historyRows(cli),
    containers: ids(["container", "ls", "--all", "--quiet", "--no-trunc"]),
    images: ids(["image", "ls", "--all", "--quiet", "--no-trunc"]),
    volumes: ids(["volume", "ls", "--quiet"]),
  });
  const before = snapshot();
  return () => {
    const after = snapshot();
    const same = (a, b) => a.size === b.size && [...a].every(value => b.has(value));
    requireSafe(before.engine && before.engine === after.engine, "Motore Docker cambiato");
    requireSafe(before.history.size === after.history.size &&
      [...before.history].every(([id, row]) => after.history.get(id)?.name === row.name),
      "Cronologia BuildKit cambiata");
    requireSafe(same(before.containers, after.containers) && same(before.volumes, after.volumes),
      "Inventario container o volumi cambiato");
    const allowed = new Set(before.images);
    if (!same(allowed, after.images)) allowed.add(cli(["image", "inspect", "--format", "{{.Id}}", base]));
    requireSafe(same(allowed, after.images), "Inventario immagini cambiato");
    return { volumes: before.volumes.size, builds: before.history.size };
  };
}
