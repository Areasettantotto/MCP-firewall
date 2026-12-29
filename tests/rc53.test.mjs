import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tsImport } from "tsx/esm/api";
const { parseRuntime, requiresAsk, reviewFor } = await tsImport("../apps/dashboard/src/lib/publication.ts", import.meta.url);

const list = "filesystem__list_directory";
const read = "filesystem__read_text_file";
const context = { collection:"lab-orders", revision:randomUUID() };
const publication = { ...context, count:2 };
const state = { adapter:"filesystem", ready:true, publication };
const runtime = parseRuntime(state);
const row = { id:randomUUID(), tool_name:read, arguments_json:{ ...context, file_id:"guida.md", bytes:0 } };

test("RC5.3 dashboard accepts only public snapshot metadata", () => {
  assert.deepEqual(runtime,state);
  for (const change of [{ count:101 }, { count:0 }, { count:1.5 }, { collection:"lab-../x" },
    { revision:"stale" }, { documents:[] }, { sha256:"private" }])
    assert.equal(parseRuntime({ ...state, publication:{ ...publication, ...change } }),null);
  assert.equal(parseRuntime({ ...state, ready:false }),null);
  assert.equal(parseRuntime({ ...state, adapter:"mock" }),null);
});

test("RC5.3 mock and time have no publication", () => {
  for (const adapter of ["mock","time"]) {
    const data = { adapter, ready:true, publication:null };
    assert.deepEqual(parseRuntime(data),data);
    assert.equal(reviewFor(row,data),null);
    assert.equal(requiresAsk(adapter + "__test",data),false);
  }
});

test("RC5.3 custom list needs ASK while demo keeps list ALLOW", () => {
  const demo = parseRuntime({ ...state, publication:{ ...publication, collection:"demo-v1" } });
  assert.ok(demo);
  assert.equal(requiresAsk(list,demo),false);
  assert.equal(requiresAsk(list,runtime),true);
  assert.equal(requiresAsk(read,demo),true);
  assert.equal(requiresAsk(read,runtime),true);
});

test("RC5.3 dashboard sends exactly the displayed fields for list and read", () => {
  assert.deepEqual(reviewFor(row,runtime),{ tool_name:read,...row.arguments_json });
  const listing = { ...row, tool_name:list, arguments_json:context };
  assert.deepEqual(reviewFor(listing,runtime),{ tool_name:list,...context });
  assert.equal(reviewFor({ ...row, tool_name:list },runtime),null);
});

test("RC5.3 dashboard refuses stale or unavailable requests", () => {
  assert.equal(reviewFor(row,null),null);
  assert.equal(reviewFor({ ...row, id:"invalid" },runtime),null);
  for (const change of [{ revision:randomUUID() }, { collection:"demo-v1" }, { file_id:"../x.md" },
    { bytes:-1 }, { bytes:65537 }, { bytes:"2" }, { path:"private" }])
    assert.equal(reviewFor({ ...row, arguments_json:{ ...row.arguments_json,...change } },runtime),null);
});
