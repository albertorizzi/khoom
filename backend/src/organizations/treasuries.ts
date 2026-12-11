// How many treasuries an organization has: the active ones, not those still being created
// or whose creation failed.
import { and, count, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts } from "../db/schema.ts";

export async function treasuryCounts(
  db: Db,
  organizationIds: string[],
): Promise<Map<string, number>> {
  if (organizationIds.length === 0) return new Map();
  const rows = await db
    .select({ organizationId: accounts.organizationId, total: count() })
    .from(accounts)
    .where(and(inArray(accounts.organizationId, organizationIds), eq(accounts.status, "active")))
    .groupBy(accounts.organizationId);
  return new Map(rows.map((row) => [row.organizationId, row.total]));
}
