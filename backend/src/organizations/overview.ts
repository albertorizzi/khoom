import type { OrganizationOverview } from "@khoom/model";
import { and, count, eq, gt, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, members, transactions } from "../db/schema.ts";
import { requireMembership } from "./access.ts";

export async function organizationOverview(
  db: Db,
  organizationId: string,
  userId: string,
  now = new Date(),
): Promise<OrganizationOverview> {
  const { member } = await requireMembership(db, organizationId, userId);
  const generatedAt = now.toISOString();
  if (!member.isAdmin && !member.isSigner) return { generatedAt, operations: null };
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
  const [active, pending, employees, confirmed] = await Promise.all([
    db
      .select({ n: count() })
      .from(accounts)
      .where(and(eq(accounts.organizationId, organizationId), eq(accounts.status, "active"))),
    db
      .select({ n: count() })
      .from(transactions)
      .where(
        and(
          eq(transactions.organizationId, organizationId),
          inArray(transactions.status, ["awaiting_approvals", "awaiting_signatures", "submitted"]),
          isNotNull(transactions.accountId),
          // Expiry is settled lazily: a proposal past its deadline is no longer pending,
          // even before a read marks it `expired`.
          or(
            and(
              eq(transactions.status, "awaiting_approvals"),
              or(isNull(transactions.proposalExpiresAt), gt(transactions.proposalExpiresAt, now)),
            ),
            and(
              ne(transactions.status, "awaiting_approvals"),
              or(isNull(transactions.validUntil), gt(transactions.validUntil, now)),
            ),
          ),
        ),
      ),
    db
      .select({ n: count() })
      .from(members)
      .where(and(eq(members.organizationId, organizationId), eq(members.isEmployee, true))),
    db
      .select({
        date: sql<string>`to_char(${transactions.confirmedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
        n: count(),
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.organizationId, organizationId),
          eq(transactions.status, "confirmed"),
          isNotNull(transactions.accountId),
          gte(transactions.confirmedAt, start),
        ),
      )
      .groupBy(sql`to_char(${transactions.confirmedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`),
  ]);
  const counts = new Map(confirmed.map((one) => [one.date, one.n]));
  const activity = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    return { date, count: counts.get(date) ?? 0 };
  });
  return {
    generatedAt,
    operations: {
      activeTreasuries: active[0]!.n,
      pendingProposals: pending[0]!.n,
      employees: employees[0]!.n,
      activity,
    },
  };
}
