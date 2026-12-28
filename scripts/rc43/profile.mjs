import { requireSafe } from "../rc41/contract.mjs";

export const bootstrap = "packages/proxy/dist/isolated.js";
export const profile = (port, network, image, label) => [
  "create", "-i", "--pull=never", "--read-only", "--cap-drop=ALL",
  "--security-opt=no-new-privileges:true", "--user=10001:10001",
  "--pids-limit=64", "--memory=256m", "--cpus=1", "--log-driver=none",
  "--label", label, "--network", network, "--publish", "127.0.0.1:" + port + ":3001",
  "--entrypoint=node", image, bootstrap,
];

export function verifyProfile(info, port, network, image, revision) {
  const { Config: cfg, HostConfig: host, Mounts: mounts } = info;
  const bindings = host.PortBindings?.["3001/tcp"];
  requireSafe(info.Image === image && cfg.User === "10001:10001" &&
    cfg.Labels["mcp.firewall.run"] === revision &&
    cfg.Entrypoint?.length === 1 && cfg.Entrypoint[0] === "node" &&
    cfg.Cmd?.length === 1 && cfg.Cmd[0] === bootstrap &&
    cfg.OpenStdin && !cfg.Tty && !host.Privileged && host.ReadonlyRootfs &&
    host.NetworkMode === network && !host.Devices?.length && !host.DeviceRequests?.length &&
    !host.PidMode && !host.PublishAllPorts && !host.CapAdd?.length &&
    host.CapDrop?.includes("ALL") && host.SecurityOpt?.some(s => /^no-new-privileges([:=]true)?$/.test(s)) &&
    host.PidsLimit === 64 && host.Memory === 268435456 && host.NanoCpus === 1000000000 &&
    !host.Binds?.length && !host.VolumesFrom?.length && mounts.length === 0 &&
    host.LogConfig?.Type === "none" && bindings?.length === 1 &&
    Object.keys(host.PortBindings).length === 1 && bindings[0].HostIp === "127.0.0.1" &&
    bindings[0].HostPort === String(port) &&
    cfg.Env.every(s => /^(PATH|NODE_VERSION|YARN_VERSION|HOME|LANG|NODE_ENV)=/.test(s)),
    "Profilo proxy non conforme");
}

export function projectConfig(config, revision) {
  const allowed = ["MCP_API_KEY", "MCP_APPROVAL_KEY", "MCP_DOWNSTREAM_TIMEOUT_MS", "DASHBOARD_ORIGIN",
    "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL",
    "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "TELEGRAM_DAILY_SUMMARY_HOUR"];
  const a = config.MCP_API_KEY?.trim(), b = config.MCP_APPROVAL_KEY?.trim();
  requireSafe(a && b && a !== b, "Servono due chiavi distinte");
  return { ...Object.fromEntries(allowed.filter(k => config[k]).map(k => [k, config[k]])),
    MCP_FS_REVISION: revision };
}
