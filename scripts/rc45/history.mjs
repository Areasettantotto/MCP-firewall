// BuildKit writes the ref on the host. Never accept a builder, name or ID from MCP.
export function removeCompleted(docker, targets, readRows) {
  const history = (...args) => docker(["buildx", "history", ...args]);
  const list = readRows ?? (() => history("ls", "--no-trunc").split("\n").map(line => line.trim().split(/\s+/)));
  const rows = list();
  const ids = [];
  for (const [id, name] of targets) {
    if (!/^[a-z0-9]{25}$/.test(id) || !(name === "MCP-firewall" || /^rc41-[a-zA-Z0-9]{6}$/.test(name)))
      throw Error("Build non riconosciuta");
    const matches = rows.filter(row => row[0] === id);
    if (!matches.length) continue;
    if (matches.length !== 1 || matches[0][1] !== name || matches[0][2] !== "Completed")
      throw Error("Build non conclusa o nome inatteso");
    ids.push(id);
  }
  if (ids.length) history("rm", ...ids);
  if (list().some(row => ids.includes(row[0]))) throw Error("Cronologia non ripulita");
  return ids.length;
}

export function buildId(metadata) {
  const ref = metadata["buildx.build.ref"];
  if (typeof ref !== "string" || !/^[\w.-]+\/[\w.-]+\/[a-z0-9]{25}$/.test(ref))
    throw Error("Riferimento BuildKit assente o non valido");
  return ref.split("/")[2];
}
