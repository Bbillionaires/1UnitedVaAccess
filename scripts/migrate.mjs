// Applies migrations/*.sql to DATABASE_URL, once each.
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL first. (Local development without it migrates itself.)");
  process.exit(1);
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("select pg_advisory_lock(918273)");
  await client.query("create table if not exists schema_migrations (name text primary key)");
  await client.query("alter table schema_migrations enable row level security");
  const { rows } = await client.query("select name from schema_migrations");
  const done = new Set(rows.map((r) => r.name));
  const dir = path.join(import.meta.dirname, "../migrations");
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    await client.query("begin");
    try {
      await client.query(fs.readFileSync(path.join(dir, name), "utf8"));
      await client.query("insert into schema_migrations values ($1)", [name]);
      await client.query("commit");
      console.log("applied", name);
    } catch (e) {
      await client.query("rollback");
      throw e;
    }
  }
  console.log("database is up to date");
} finally {
  await client.end();
}
