import { launch } from "./launcher.js";

const failure = await launch(process.argv.slice(2)).catch(() => "startup");
if (failure) {
  console.error("Codex unavailable (" + failure + ").");
  process.exitCode = 1;
}
