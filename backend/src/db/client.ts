// The database connection. PGlite (Postgres compiled to WebAssembly, inside this process) is
// the default, so `just frontend`, the tests and CI need no Docker and no DATABASE_URL;
// setting DATABASE_URL switches to a Postgres server with the same schema and migrations.
// PGlite allows one process at a time: run one backend.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema.ts";

/** Both drivers answer to this, so nothing above this file knows which one it got. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type DbHandle = {
  db: Db;
  /** Applies every migration of `backend/drizzle`. Called at start-up and in tests. */
  migrate(): Promise<void>;
  close(): Promise<void>;
};

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

/**
 * Opens the database. With no `url`, PGlite in `dataDir` — `"memory://"` for a throwaway one,
 * which is what tests use.
 */
export function createDb({ url, dataDir }: { url?: string; dataDir?: string } = {}): DbHandle {
  if (url) {
    const sql = postgres(url);
    const db = drizzlePostgres(sql, { schema });
    return {
      db,
      migrate: () => migratePostgres(db, { migrationsFolder: MIGRATIONS }),
      close: () => sql.end(),
    };
  }
  const dir = dataDir ?? "./.data";
  // PGlite creates one level only, so a nested data directory must exist first.
  if (!dir.includes("://")) mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  const db = drizzlePglite(client, { schema });
  return {
    db,
    migrate: () => migratePglite(db, { migrationsFolder: MIGRATIONS }),
    close: () => client.close(),
  };
}
