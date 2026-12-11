import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createDb } from "../src/db/client.ts";

it("applies participation migration when the enum label already exists", async () => {
  const handle = createDb({ dataDir: "memory://" });
  try {
    await handle.migrate();
    // Reproduce a database whose schema changed before its migration was recorded.
    await handle.db.execute(
      sql`DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)`,
    );
    await expect(handle.migrate()).resolves.toBeUndefined();
    const result = await handle.db.execute(
      sql`SELECT count(*)::int AS n FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'signature_kind' AND e.enumlabel = 'cardano_intent'`,
    );
    expect((result as { rows: { n: number }[] }).rows[0]).toMatchObject({ n: 1 });
  } finally {
    await handle.close();
  }
});
