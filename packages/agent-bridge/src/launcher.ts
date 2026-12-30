import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, mkdtempSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isProfile, select, type Profile } from "./profiles.js";

const bridge = fileURLToPath(new URL("./index.js", import.meta.url));
const root = realpathSync(fileURLToPath(new URL("../../../", import.meta.url)));

export function environment(source: NodeJS.ProcessEnv) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["HOME", "USER", "LANG", "LC_ALL", "TERM", "COLORTERM", "CODEX_HOME"])
    if (source[key]) env[key] = source[key];
  // npm prepends project-local executables. Never resolve Codex from the checkout.
  const paths = new Set<string>();
  for (const path of (source.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(path) || path.endsWith("/node_modules/.bin")) continue;
    try {
      const dir = realpathSync(path);
      if (dir !== root && !dir.startsWith(root + sep) && !dir.endsWith("/node_modules/.bin")) paths.add(dir);
    } catch { /* Missing PATH entries are irrelevant. */ }
  }
  env.PATH = [...paths].join(delimiter);
  return env;
}

export function executable(env: NodeJS.ProcessEnv) {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    try {
      const file = realpathSync(join(dir, "codex"));
      accessSync(file, constants.X_OK);
      if (!file.startsWith(root + sep) && statSync(file).isFile()) return file;
    } catch { /* Continue the fixed-name search. */ }
  }
  throw Error();
}

export function registration(profile: Profile, extra: string[] = []) {
  select(profile, extra);
  const options = {
    command: process.execPath,
    args: [bridge, "stdio", "--profile", profile, ...extra],
    env_vars: ["MCP_AGENT_KEY_FILE"],
    startup_timeout_sec: 20,
    tool_timeout_sec: 170,
    required: true,
  };
  return Object.entries(options).flatMap(([key, value]) =>
    ["-c", `mcp_servers.firewall_${profile}.${key}=${JSON.stringify(value)}`]);
}

export function unregistered(output: string, profile: Profile) {
  const rows: unknown = JSON.parse(output);
  return Array.isArray(rows) && rows.every(row => typeof row?.name === "string" &&
    row.name.toLowerCase() !== "firewall_" + profile);
}

export async function launch(args: string[]) {
  const [flag, profile, ...extra] = args;
  const keyFile = process.env.MCP_AGENT_KEY_FILE;
  if (flag !== "--profile" || !isProfile(profile) || !keyFile)
    return "configuration";
  let config: string[];
  try { config = registration(profile, extra); } catch { return "configuration"; }
  if (profile === "filesystem")
    console.error("An approved listing shows every alias and size. The read selection only limits document contents.");
  const env = environment(process.env);
  let cli: string;
  try { cli = executable(env); } catch { return "cli"; }
  const cwd = realpathSync(mkdtempSync("/tmp/mcp-firewall-"));
  try {
    const list = spawnSync(cli, ["mcp", "list", "--json"], {
      cwd, env, encoding: "utf8", timeout: 20_000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    });
    if (list.status !== 0) return "cli";
    if (!unregistered(list.stdout, profile)) return "registration";
    const check = spawnSync(process.execPath, [bridge, "check", ...args], {
      cwd, env: { MCP_AGENT_KEY_FILE: keyFile }, timeout: 21_000, stdio: "ignore",
    });
    if (check.status !== 0) return "check";

    // No initial prompt, shell, automatic approval flag or global registration.
    const child = spawn(cli, ["--no-daemon", "--sandbox", "read-only", ...config],
      { cwd, env: { ...env, MCP_AGENT_KEY_FILE: keyFile }, stdio: "inherit" });
    const forward = (signal: NodeJS.Signals) => { child.kill(signal); };
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    for (const signal of signals) process.on(signal, forward);
    try {
      const status = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      return status === 0 ? undefined : "session";
    } finally {
      for (const signal of signals) process.off(signal, forward);
    }
  } finally {
    // Never recursively delete files an operator may have created.
    try { rmdirSync(cwd); } catch { console.error("Temporary directory retained."); }
  }
}
