import { readFileSync } from "node:fs";
import { join } from "node:path";

export function verifyPins(base, dockerfile, pkg, lock) {
  const name = "@modelcontextprotocol/server-filesystem";
  const version = "2.6.0";
  if (!/^node@sha256:[a-f0-9]{64}$/.test(base) ||
      !dockerfile.startsWith("ARG BASE=" + base + "\nFROM ${BASE}\n"))
    throw Error("Base Node non verificata");
  if (pkg.dependencies?.[name] !== version || lock.lockfileVersion !== 3 ||
      lock.packages?.[""]?.dependencies?.[name] !== version ||
      lock.packages?.["node_modules/" + name]?.version !== version)
    throw Error("Versione Filesystem non verificata");
  for (const [path, dep] of Object.entries(lock.packages)) {
    if (!path) continue;
    if (!dep.resolved?.startsWith("https://registry.npmjs.org/") ||
        !/^sha512-[A-Za-z0-9+/]{86}==$/.test(dep.integrity))
      throw Error("Origine o integrità dipendenza non verificata");
  }
  return base;
}

export function readPins(dir) {
  const read = file => readFileSync(join(dir, file), "utf8");
  return verifyPins(read("base-image.txt").trim(), read("Dockerfile"),
    JSON.parse(read("package.json")), JSON.parse(read("package-lock.json")));
}
