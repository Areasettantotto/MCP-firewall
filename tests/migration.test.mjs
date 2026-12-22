import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("schema, seed, RLS e pubblicazione su Postgres temporaneo", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.jwt() returns jsonb language sql stable as $$
      select current_setting('request.jwt.claims', true)::jsonb
    $$;
    create publication supabase_realtime;
  `);
  await pg.exec(await readFile("supabase/migrations/0001_init.sql", "utf8"));
  const count = async (sql) => (await pg.query(sql)).rows.length;
  assert.equal(await count("select * from pg_publication_tables where pubname='supabase_realtime'"), 3);
  await pg.exec("set role anon");
  await assert.rejects(pg.query("select * from policies"), /permission denied/);
  await pg.exec("set role authenticated");
  assert.equal(await count("select * from policies"), 0);
  await assert.rejects(
    pg.query("insert into policies(tool_pattern,action) values ('*','allow')"),
    /row-level security/,
  );
  await pg.exec(`set request.jwt.claims = '{"app_metadata":{"firewall_admin":true}}'`);
  assert.equal(await count("select * from policies"), 2);
  await pg.exec("insert into policies(tool_pattern,action) values ('*','block')");
  await assert.rejects(pg.query("update pending_approvals set status='approved'"), /permission denied/);
});
