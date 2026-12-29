import { spawnSync } from "node:child_process";
import { desktopCheck } from "./desktop.mjs";

function cli(args, timeout=30000) {
  const result = spawnSync("docker",args,{ encoding:"utf8",timeout,maxBuffer:8 * 1024 * 1024 });
  if (result.error || result.status !== 0)
    throw Error("Docker non disponibile o comando fallito (" + args.slice(0,2).join(" ") + ")");
  return result.stdout.trim();
}
function validate(recover) {
  const args = ["scripts/validate-rc54.sh"];
  if (recover) args.push("--report-builds");
  const result = spawnSync("bash",args,{
    stdio:recover ? ["inherit","inherit","inherit","pipe"] : "inherit",
    maxBuffer:4096,
  });
  if (result.error || result.status !== 0) throw Error("Validazione incompleta, riavvio annullato");
  if (recover) {
    try { return JSON.parse(result.output[3].toString("utf8")); }
    catch { throw Error("Riferimenti BuildKit della sessione assenti o non validi"); }
  }
}

try {
  const args = process.argv.slice(2);
  const recover = args[1] === "--recover-builds";
  if (recover) args.splice(1,1);
  if (args[0] !== "--restart-desktop" || !(args.length === 1 ||
      (args.length === 3 && args[1] === "--expect-only" && /^[a-zA-Z0-9._/-]{1,120}$/.test(args[2]))))
    throw Error("Uso: bash scripts/validate-rc55.sh --restart-desktop [--recover-builds] [--expect-only docker/8.2]");
  if (process.platform !== "darwin" ||
      ["DOCKER_HOST","DOCKER_CONTEXT","DOCKER_CONFIG","BUILDX_CONFIG","BUILDX_BUILDER"].some(key => process.env[key]))
    throw Error("Usare Docker Desktop locale su macOS senza override");
  await desktopCheck({cli,validate,recover,only:args[2]});
  console.log(recover ? "RC5.5.1 VALIDATA IN LOCALE" : "RC5.5 VALIDATA IN LOCALE");
} catch (error) {
  console.error("RC5.5 STOP |", error.message);
  process.exitCode = 1;
}
