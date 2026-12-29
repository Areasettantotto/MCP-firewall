import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateCollection, CollectionError } from "../scripts/rc51/validate.mjs";

const example = readFileSync(new URL("../scripts/rc51/synthetic.json", import.meta.url));
const expected = { collection: "lab-orders", count: 2, bytes: 29,
  fingerprint: "0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6" };
const doc = (text = "", file_id = "a.txt") => ({ file_id, text });
const input = (documents = [doc()], collection = "lab-a") => ({ schema: 1, collection, documents });
const check = value => validateCollection([Buffer.from(typeof value === "string" ? value : JSON.stringify(value))]);
const reject = value => assert.rejects(check(value), CollectionError);
const cli = (data, ...args) => spawnSync(process.execPath, [
  fileURLToPath(new URL("../scripts/rc51/collection.mjs", import.meta.url)), ...args,
], { input: data, encoding: "utf8", env: { PATH: "" }, timeout: 10000 });

test("RC5.1 offline CLI prints only the reviewed summary", () => {
  const result = cli(example, "--check");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), expected);
});

test("RC5.1 rejects paths, extra switches and malformed data without disclosing input", () => {
  for (const [data, args] of [['{"schema":1,"collection":"PRIVATE\\q"}', ["--check"]],
    [example, ["--check", "PRIVATE"]], [example, ["--publish"]], ["", ["--check"]]]) {
    const result = cli(data, ...args);
    assert.ok([1, 2].includes(result.status));
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /PRIVATE|guida|lab-orders|at |Error|\.mjs:\d/);
  }
});

test("RC5.1 canonical order is independent of member order and JSON escapes", async () => {
  const {documents} = JSON.parse(example);
  const reordered = { documents: documents.reverse().map(({text,file_id}) => ({text,file_id})),
    collection: "lab-orders", schema: 1 };
  assert.deepEqual(await check(JSON.stringify(reordered).replace("guida", "\\u0067uida")), expected);
  assert.notEqual((await check(input(documents, "lab-b"))).fingerprint, expected.fingerprint);
});

test("RC5.1 handles chunked UTF-8, quotes, backslashes, CRLF and empty documents", async () => {
  const content = 'Caffè ☕ "a" \\ ';
  const text = content + "\r\n";
  const data = Buffer.from(JSON.stringify(input([doc(text)])));
  const result = await validateCollection(Array.from(data, b => Buffer.from([b])));
  assert.equal(result.bytes, Buffer.byteLength(text));
  const lf = await check(input([doc(content + "\n")]));
  assert.equal(result.bytes, lf.bytes + 1);
  assert.notEqual(result.fingerprint, lf.fingerprint);
  assert.equal((await check(input())).bytes, 0);
});

test("RC5.1 rejects malformed UTF-8, BOM, NUL and unpaired surrogates", async () => {
  for (const bytes of [[0xef,0xbb,0xbf],[0xc0,0x80],[0xff]])
    await assert.rejects(validateCollection([Buffer.from(bytes), example]), CollectionError);
  const parts = JSON.stringify(input([doc("HERE")])).split("HERE");
  await assert.rejects(validateCollection([Buffer.from(parts[0]), Buffer.of(0xff), Buffer.from(parts[1])]), CollectionError);
  for (const text of ["\0","\ud800","\udfff"]) await reject(input([doc(text)]));
});

test("RC5.1 rejects duplicate keys even with escapes, extra fields and trailing data", async () => {
  const json = JSON.stringify(input());
  const trailingComma = '{"schema":1,"collection":"lab-a","documents":[' + JSON.stringify(doc()) + ' ,]}';
  for (const bad of [json + "{}", json + ",", json.slice(0,-1), trailingComma,
    json.replace('"schema"', '"sch\\u0065ma":1,"schema"'),
    json.replace('"text"', '"text":"first","te\\u0078t"'),
    json.replace('"schema"', '"__proto__":{},"schema"'),
    {...input(), path:"/tmp"}, input([{...doc(), path:"other"}]), input([{text:"x"}]),
    {...input(), schema:2}, {...input(), schema:"1"}, input([doc(false)]), input([doc(42)]),
    input([doc(null)]), input([doc({})]), input([doc([])]), input({}), [], "[]", "[".repeat(50000)])
    await reject(bad);
});

test("RC5.1 reserves the demo and checks exact collection and alias grammar", async () => {
  for (const id of ["demo-v1","lab-","lab-X","lab-../x","lab-a\n","lab-"+"a".repeat(28)])
    await reject(input([doc()],id));
  for (const alias of ["../a.md","/a.md","a\\b.md","a%2emd","a.md\n",".env","a.MD","a.b.txt","a".repeat(49)+".md"])
    await reject(input([doc("",alias)]));
  await reject(input([doc(),doc("different")]));
  await check(input([doc("","a".repeat(48)+".txt")],"lab-"+"a".repeat(27)));
});

test("RC5.1 enforces 1 to 100 documents", async () => {
  const docs = Array.from({length:100}, (_,i) => doc("", i+".md"));
  assert.equal((await check(input(docs))).count, 100);
  await reject(input([]));
  await reject(input([...docs,doc()]));
});

test("RC5.1 enforces byte limits for a single file and the whole collection", async () => {
  const text = "é".repeat(32768);
  const docs = Array.from({length:64}, (_,i) => doc(text, i+".txt"));
  assert.equal((await check(input(docs))).bytes, 4194304);
  await reject(input([doc(text+"x")]));
  await reject(input([...docs,doc("x")]));
});

test("RC5.1 rejects over 8 MiB before consuming the rest of the stream", async () => {
  const pad = Buffer.alloc(8388608-example.length, 32);
  assert.deepEqual(await validateCollection([pad,example]), expected);
  let exhausted = false;
  async function* tooLarge() {
    yield pad;
    yield example;
    yield Buffer.of(32);
    exhausted = true;
  }
  await assert.rejects(validateCollection(tooLarge()), /8 MiB/);
  assert.equal(exhausted, false);
});
