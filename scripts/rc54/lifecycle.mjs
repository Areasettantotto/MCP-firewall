import { readFileSync } from "node:fs";
import { reviewedCollection } from "../rc51/validate.mjs";
import { requireSafe } from "../rc41/contract.mjs";

// Automated approvals are restricted to these two reviewed fixtures.
export async function scenarios() {
  const load = (file, hash) => reviewedCollection([readFileSync(new URL(file, import.meta.url))], hash);
  const a = await load("../rc51/synthetic.json", "0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6");
  const b = await load("./replacement.json", "fda8f8c08f9926f762904ecc7a7d4ecb9c520a34d66cc64925299d4c7a506940");
  requireSafe(a.summary.collection === b.summary.collection && a.files[0].alias === b.files[0].alias &&
    a.files[0].bytes !== b.files[0].bytes, "Scenario di sostituzione non valido");
  const state = { revisions:new Set() };
  return [{ phase:"A", snapshot:a, state }, { phase:"B", snapshot:b, state }, { phase:"demo", state }];
}
