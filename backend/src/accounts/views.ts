// Treasury rows → `TreasuryAccount`, and who may read or change one.
import type { Network, TreasuryAccount } from "@khoom/model";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, members, transactions } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import type { DbOrTx } from "../transactions/service.ts";
import { type StoredSettings, toSettingsView } from "./settings.ts";

export type AccountRow = typeof accounts.$inferSelect;

/**
 * The treasury and the caller's membership of its organization. A caller who is not a member
 * gets the same 404 as for a treasury that does not exist, so ids cannot be probed; a member who
 * is not an admin is told so when `admin` is asked.
 */
export async function requireAccount(
  db: Db,
  accountId: string,
  userId: string,
  { admin = false }: { admin?: boolean } = {},
) {
  const [found] = await db
    .select({ account: accounts, member: members })
    .from(accounts)
    .innerJoin(
      members,
      and(eq(members.organizationId, accounts.organizationId), eq(members.userId, userId)),
    )
    .where(eq(accounts.id, accountId));
  if (!found) throw apiError(404, "ACCOUNT_NOT_FOUND", "There is no such treasury.");
  if (admin && !found.member.isAdmin) {
    throw apiError(403, "NOT_AN_ADMIN", "Only an admin of the organization can do that.");
  }
  return found;
}

/** The API view of treasury rows, with their signers' names and creation transactions. */
export async function toTreasuryAccounts(
  db: DbOrTx,
  rows: readonly AccountRow[],
): Promise<TreasuryAccount[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const memberIds = [
    ...new Set(rows.flatMap((r) => (r.settings as StoredSettings).signers.map((s) => s.memberId))),
  ];
  const names = new Map(
    memberIds.length === 0
      ? []
      : (
          await db
            .select({ id: members.id, displayName: members.displayName })
            .from(members)
            .where(inArray(members.id, memberIds))
        ).map((m) => [m.id, m.displayName]),
  );
  // The latest creation transaction of each: a creation started again replaces the old one.
  const creations = await db
    .select({ id: transactions.id, accountId: transactions.accountId, txHash: transactions.txHash })
    .from(transactions)
    .where(and(inArray(transactions.accountId, ids), eq(transactions.kind, "account_create")))
    .orderBy(desc(transactions.createdAt));
  const creationOf = new Map<string, { id: string; txHash: string | null }>();
  for (const c of creations) {
    if (c.accountId && !creationOf.has(c.accountId)) creationOf.set(c.accountId, c);
  }
  return rows.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    address: row.address,
    scriptHash: row.scriptHash,
    stake: "self",
    network: row.network as Network,
    settings: toSettingsView(row.settings as StoredSettings, names),
    status: row.status,
    txHash: creationOf.get(row.id)?.txHash ?? null,
    creationTransactionId: creationOf.get(row.id)?.id ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function toTreasuryAccount(db: DbOrTx, row: AccountRow): Promise<TreasuryAccount> {
  const [view] = await toTreasuryAccounts(db, [row]);
  if (!view) throw new Error("no view of the account");
  return view;
}
