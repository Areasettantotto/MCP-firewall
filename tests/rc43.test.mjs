import { test } from "node:test";
import assert from "node:assert/strict";
import { eligible } from "../scripts/rc43/cleanup.mjs";
import { bootstrap, profile, projectConfig, verifyProfile } from "../scripts/rc43/profile.mjs";

const image = "sha256:" + "a".repeat(64);
const revision = "rc43-test";
const network = "mcp-" + revision;
function container() {
  return {
    Config: { User: "10001:10001", OpenStdin: true, Tty: false, Env: ["NODE_ENV=production"],
      Labels: { "mcp.firewall.run": revision }, Entrypoint: ["node"], Cmd: [bootstrap] },
    Image: image, Mounts: [],
    HostConfig: { Privileged: false, ReadonlyRootfs: true, NetworkMode: network,
      CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges:true"], PidsLimit: 64, Memory: 268435456,
      NanoCpus: 1000000000, LogConfig: { Type: "none" },
      PortBindings: { "3001/tcp": [{ HostIp: "127.0.0.1", HostPort: "3210" }] } },
  };
}

test("isolated proxy has no Docker control channel or host mounts", () => {
  const args = profile(3210, network, image, "mcp.firewall.run=" + revision);
  assert.ok(args.includes("127.0.0.1:3210:3001"));
  assert.doesNotMatch(args.join(" "), /--mount|--volume|--env|docker.sock|--privileged/);
  const verify = info => verifyProfile(info,3210,network,image,revision);
  verify(container());
  for (const change of [
    i => i.Config.User = "0", i => i.Mounts.push({ Destination: "/data" }),
    i => i.Config.Env.push("MCP_API_KEY=test"), i => i.HostConfig.ReadonlyRootfs = false,
    i => i.HostConfig.PidMode = "host", i => i.HostConfig.PublishAllPorts = true,
    i => i.HostConfig.DeviceRequests = [{}], i => i.HostConfig.CapAdd = ["SYS_ADMIN"], i => i.HostConfig.NetworkMode = "host",
    i => i.HostConfig.Privileged = true, i => i.HostConfig.Binds = ["/var/run/docker.sock"],
    i => i.HostConfig.PortBindings["3001/tcp"][0].HostIp = "0.0.0.0",
    i => i.HostConfig.SecurityOpt = [], i => i.Config.Cmd = ["other"],
  ]) {
    const info = container();
    change(info);
    assert.throws(() => verify(info));
  }
});

test("bootstrap passes only allowed settings and requires distinct keys", () => {
  const keys = { MCP_API_KEY: "client", MCP_APPROVAL_KEY: "admin" };
  assert.deepEqual(projectConfig({ ...keys, DOCKER_HOST: "hidden", NODE_OPTIONS: "ignored",
    MCP_DOWNSTREAM: "mock", TOKEN: "secret" }, revision), { ...keys, MCP_FS_REVISION: revision });
  assert.throws(() => projectConfig({}, revision));
  assert.throws(() => projectConfig({ ...keys, MCP_API_KEY: " admin " }, revision));
});

test("cleanup never selects a tagged, shared, current or unrelated image", () => {
  const info = { Id: image, RepoTags: [], RepoDigests: [], Config: { User: "1000:1000",
    Entrypoint: ["node", "/opt/filesystem/node_modules/@modelcontextprotocol/server-filesystem/dist/index.js",
      "--read-only", "/data"] } };
  const filter = (row, used = [], keep = []) => eligible(row, image, new Set(used), new Set(keep));
  assert.ok(filter(info));
  assert.ok(!filter(info, [image]));
  assert.ok(!filter(info, [], [image]));
  assert.ok(!filter({ ...info, RepoTags: ["project:tag"] }));
  assert.ok(!filter({ ...info, RepoDigests: ["external@digest"] }));
  assert.ok(!filter({ ...info, Config: { User: "1000:1000", Entrypoint: ["other"] } }));
  assert.ok(!filter({ ...info, Id: "different" }));
});
