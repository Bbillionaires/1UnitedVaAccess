import fs from "node:fs";
import path from "node:path";

export type Row = Record<string, any>;
export interface Db {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}
interface Root extends Db {
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

// bigint ids and counts comfortably fit in a JS number here.
const INT8 = 20;

async function connectPostgres(url: string): Promise<Root> {
  const { default: pg } = await import("pg");
  pg.types.setTypeParser(INT8, Number);
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  return {
    query: async (sql, params = []) => (await pool.query(sql, params)).rows as any,
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const out = await fn({ query: async (s, p = []) => (await c.query(s, p as any[])).rows as any });
        await c.query("commit");
        return out;
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

/** Local development and tests: an embedded Postgres, nothing to install. */
async function connectEmbedded(): Promise<Root> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.PGLITE_DIR ?? "./.data/pg";
  if (!dir.startsWith("memory:")) fs.mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir, { parsers: { [INT8]: Number } });
  await lite.exec("create table if not exists schema_migrations (name text primary key)");
  const done = new Set((await lite.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
  const folder = path.join(process.cwd(), "migrations");
  for (const name of fs.readdirSync(folder).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    await lite.transaction(async (t) => {
      await t.exec(fs.readFileSync(path.join(folder, name), "utf8"));
      await t.query("insert into schema_migrations values ($1)", [name]);
    });
  }
  const root: Root = {
    query: async (sql, params = []) => (await lite.query(sql, params as any[])).rows as any,
    tx: (fn) => lite.transaction((t) => fn({ query: async (s, p = []) => (await t.query(s, p as any[])).rows as any })) as any,
  };
  if (process.env.NODE_ENV === "development") {
    const { seedSampleVas } = await import("./sample-data");
    await seedSampleVas(root);
  }
  return root;
}

const g = globalThis as unknown as { __db?: Promise<Root> };
function root(): Promise<Root> {
  if (!g.__db) {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.NODE_ENV === "production") throw new Error("DATABASE_URL is not set");
    g.__db = url ? connectPostgres(url) : connectEmbedded();
    g.__db.catch(() => (g.__db = undefined));
  }
  return g.__db;
}

export const db: Root = {
  query: async (sql, params) => (await root()).query(sql, params),
  tx: async (fn) => (await root()).tx(fn),
};

export async function one<T = Row>(d: Db, sql: string, params?: unknown[]): Promise<T | undefined> {
  return (await d.query<T>(sql, params))[0];
}
