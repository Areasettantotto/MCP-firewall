import { hasCustomSnapshot } from "./adapters/publication.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "./config.js";

export const ruleInput = z
  .object({
    tool_pattern: z.string().trim().min(1).max(128),
    action: z.enum(["allow", "ask", "block"]),
    max_calls_per_min: z.number().int().min(1).max(100000),
    enabled: z.boolean(),
  })
  .strict();
type Rule = z.infer<typeof ruleInput> & { id: string; created_at: string };
export const localRules: Rule[] = ["verifica_stato_ordine", "cancella_ordine"].map(
  (tool_pattern, i) => ({
    id: randomUUID(),
    tool_pattern,
    action: i ? "ask" : "allow",
    created_at: new Date().toISOString(),
    enabled: true,
    max_calls_per_min: 30,
  }),
);

// Only * is special. Avoid compiling user-controlled patterns into regular expressions.
export function matches(pattern: string, name: string) {
  const segments = pattern.split("*");
  if (segments.length === 1) return pattern === name;
  const first = segments.shift()!;
  const last = segments.pop()!;
  if (!name.startsWith(first) || !name.endsWith(last)) return false;
  let offset = first.length;
  for (const part of segments) {
    const next = name.indexOf(part, offset);
    if (next === -1) return false;
    offset = next + part.length;
  }
  return offset <= name.length - last.length;
}

const storedRule = ruleInput.extend({
  // Do not normalize a database pattern into a broader match.
  tool_pattern: z.string().min(1).max(128).refine((value) => value === value.trim()),
  id: z.uuid(),
  created_at: z.iso.datetime({ offset: true }),
  enabled: z.literal(true),
});
let cache: Rule[] = [];
let expires = 0;
let loading: Promise<Rule[]> | undefined;
let generation = 0;
let latestResponse = 0;

async function fetchRules(version: number): Promise<Rule[]> {
  const { data, error, count } = await db!
    .from("policies")
    .select("*", { count: "exact" })
    .eq("enabled", true)
    .order("created_at", { ascending: false });
  latestResponse = Math.max(version, latestResponse);
  // A capped or malformed response must never hide a higher-priority rule.
  const parsed = storedRule.array().safeParse(data);
  if (error || !parsed.success || count !== parsed.data.length)
    throw new Error("Policy non disponibili o incomplete");
  if (version === generation) {
    cache = parsed.data;
    expires = Date.now() + 3000;
  }
  return parsed.data;
}

const specificity = (p: Rule) =>
  p.tool_pattern.includes("*") ? p.tool_pattern.replaceAll("*", "").length : Infinity;

// Parse the offset with Date, keeping PostgreSQL's fractional seconds out of its
// millisecond conversion. BigInt preserves individual microseconds across years.
function creationMicros(timestamp: string) {
  const fraction = timestamp.match(/\.(\d+)/)?.[1] ?? "";
  const wholeSecondMs = Date.parse(timestamp.replace(/\.\d+/, ""));
  return BigInt(wholeSecondMs) * 1000n + BigInt(fraction.padEnd(6, "0").slice(0, 6));
}

const priority = { block: 0, ask: 1, allow: 2 };

function compareRules(a: Rule, b: Rule) {
  const bySpecificity = specificity(b) - specificity(a);
  if (bySpecificity) return bySpecificity;
  const left = creationMicros(a.created_at);
  const right = creationMicros(b.created_at);
  if (left !== right) return left > right ? -1 : 1;
  if (a.action !== b.action) return priority[a.action] - priority[b.action];
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function select(rules: Rule[], name: string) {
  const selected = rules
    .filter((p) => p.enabled && matches(p.tool_pattern, name))
    .sort(compareRules)[0];
  // Wildcards must never grant access to external tools, including after approval.
  const external = name.startsWith("time__") || name.startsWith("filesystem__");
  const requiresAsk = name === "filesystem__read_text_file" ||
    (name === "filesystem__list_directory" && hasCustomSnapshot());
  if (selected && ((external && selected.tool_pattern !== name) ||
      (requiresAsk && selected.action === "allow")))
    return { action: "block" as const, max_calls_per_min: selected.max_calls_per_min };
  // Snapshot mutable local rows before waiting for a human decision.
  return selected ? { ...selected } : { action: "block" as const, max_calls_per_min: 30 };
}

export async function policyFor(name: string, fresh = false) {
  if (!db) return select(localRules, name);
  if (fresh) {
    // Detach any older load. It cannot refill the cache or clear a newer load.
    expires = 0;
    loading = undefined;
    const version = ++generation;
    const rows = await fetchRules(version);
    if (version < latestResponse) throw new Error("Lettura policy superata");
    return select(rows, name);
  }
  if (Date.now() < expires) {
    const cached = select(cache, name);
    if (cached.action === "block") return cached;
  }
  if (!loading) {
    const version = ++generation;
    loading = fetchRules(version).finally(() => {
      if (version === generation) loading = undefined;
    });
  }
  const version = generation;
  const rows = await loading;
  if (version !== generation) throw new Error("Lettura policy superata");
  return select(rows, name);
}

export function unchangedApproval(
  original: Awaited<ReturnType<typeof policyFor>>,
  current: Awaited<ReturnType<typeof policyFor>>,
) {
  return (
    original.action === "ask" &&
    current.action === "ask" &&
    original.id === current.id &&
    original.tool_pattern === current.tool_pattern &&
    original.created_at === current.created_at &&
    original.max_calls_per_min === current.max_calls_per_min
  );
}

// Sliding window shared by every SSE session.
const windows = new Map<string, number[]>();
export function take(name: string, limit: number, now = Date.now()) {
  const calls = windows.get(name) ?? [];
  while (calls.length && calls[0] <= now - 60_000) calls.shift();
  if (calls.length >= limit) return false;
  calls.push(now);
  windows.set(name, calls);
  return true;
}
setInterval(() => {
  for (const [name, calls] of windows)
    if (calls[calls.length - 1] <= Date.now() - 60_000) windows.delete(name);
}, 60_000).unref();
