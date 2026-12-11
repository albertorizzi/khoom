import type { TransactionAction, TransactionActions, TransactionActionsQuery } from "@khoom/model";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, members, organizations, transactions, userWallets } from "../db/schema.ts";
import type { ClaimIntent } from "./intents.ts";
import { transactionDetails } from "./views.ts";

export async function transactionActions(
  db: Db,
  userId: string,
  query: TransactionActionsQuery = {},
): Promise<TransactionActions> {
  const [rows, wallets, treasuries] = await Promise.all([
    db
      .select({ transaction: transactions, organizationName: organizations.name, member: members })
      .from(transactions)
      .leftJoin(
        members,
        and(eq(members.organizationId, transactions.organizationId), eq(members.userId, userId)),
      )
      .innerJoin(organizations, eq(organizations.id, transactions.organizationId))
      .where(
        and(
          inArray(transactions.status, ["awaiting_approvals", "awaiting_signatures"]),
          or(
            eq(members.userId, userId),
            and(eq(transactions.kind, "claim"), eq(transactions.proposedBy, userId)),
          ),
        ),
      )
      .orderBy(desc(transactions.createdAt), desc(transactions.id)),
    db.select().from(userWallets).where(eq(userWallets.userId, userId)),
    db
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .innerJoin(
        members,
        and(eq(members.organizationId, accounts.organizationId), eq(members.userId, userId)),
      ),
  ]);
  const now = Date.now();
  const liveRows = rows.filter(({ transaction }) => {
    const deadline =
      transaction.status === "awaiting_approvals"
        ? transaction.proposalExpiresAt
        : transaction.validUntil;
    return !deadline || deadline.getTime() > now;
  });
  const details = await transactionDetails(
    db,
    liveRows.map((one) => one.transaction),
    userId,
  );
  const items: TransactionAction[] = [];
  for (const [i, detail] of details.entries()) {
    if (!detail.myAction) continue;
    const row = liveRows[i]!;
    // Keys are compared case-insensitively: Ethereum addresses may be stored checksummed.
    const signerKey = row.member?.signerKey?.toLowerCase();
    const wallet = wallets.find((one) =>
      detail.myAction === "sign"
        ? one.chain === "cardano" &&
          detail.built?.missingKeys.some(
            (key) => key.keyHash.toLowerCase() === one.key.toLowerCase(),
          )
        : one.chain === row.member?.signerType && one.key.toLowerCase() === signerKey,
    );
    if (!wallet) continue;
    items.push({
      claimSource:
        detail.kind === "claim"
          ? !(row.transaction.intent as ClaimIntent).leaf.memberId
            ? "reward"
            : "salary"
          : undefined,
      transaction: detail,
      organizationName: row.organizationName,
      treasuryName: treasuries.find((one) => one.id === detail.accountId)?.name ?? null,
      wallet: { chain: wallet.chain, address: wallet.address, key: wallet.key },
    });
  }
  const byOrg = new Map<string, number>();
  const byAccount = new Map<string, number>();
  const treasuryByOrg = new Map<string, number>();
  for (const { transaction } of items) {
    byOrg.set(transaction.organizationId, (byOrg.get(transaction.organizationId) ?? 0) + 1);
    if (transaction.accountId) {
      byAccount.set(transaction.accountId, (byAccount.get(transaction.accountId) ?? 0) + 1);
      treasuryByOrg.set(
        transaction.organizationId,
        (treasuryByOrg.get(transaction.organizationId) ?? 0) + 1,
      );
    }
  }
  const visible = items.filter(
    ({ transaction }) =>
      (!query.organizationId || transaction.organizationId === query.organizationId) &&
      (!query.accountId || transaction.accountId === query.accountId),
  );
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 20;
  return {
    items: visible.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < visible.length ? offset + limit : null,
    byOrganization: [...byOrg].map(([organizationId, count]) => ({
      organizationId,
      count,
      treasuryCount: treasuryByOrg.get(organizationId) ?? 0,
    })),
    byAccount: [...byAccount].map(([accountId, count]) => ({ accountId, count })),
  };
}
