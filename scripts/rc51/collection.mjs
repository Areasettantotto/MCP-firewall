import { CollectionError, validateCollection } from "./validate.mjs";

if (process.argv.length !== 3 || process.argv[2] !== "--check" || process.stdin.isTTY) {
  console.error("Uso: node scripts/rc51/collection.mjs --check < raccolta.json");
  process.exitCode = 2;
} else {
  try {
    const summary = await validateCollection(process.stdin);
    console.log(JSON.stringify(summary));
  } catch (error) {
    console.error(error instanceof CollectionError ? error.message : "Validazione fallita");
    process.exitCode = 1;
  }
}
