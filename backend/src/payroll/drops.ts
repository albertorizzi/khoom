// The rewards page's reads (docs/REWARDS-PLAN.md §4): an organization's drops, newest first, and
// one drop with its payrolls (one per unlock date and shard). Admins and signers of the
// organization see them, as they see its payroll; a drop of another organization answers 404.
import type { DropPayroll, RewardDrop, RewardDropDetail } from "@khoom/model";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, payrolls, rewardDrops } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { periodsOf, requireReader } from "./views.ts";

type DropRow = typeof rewardDrops.$inferSelect;

async function dropsWithPayrolls(
  db: Db,
  drops: { drop: DropRow; organizationId: string }[],
): Promise<(RewardDrop & { payrolls: DropPayroll[] })[]> {
  if (drops.length === 0) return [];
  const rows = await db
    .select({ payroll: payrolls, organizationId: accounts.organizationId, accountId: accounts.id })
    .from(payrolls)
    .innerJoin(accounts, eq(accounts.id, payrolls.ownerAccount))
    .where(
      inArray(
        payrolls.dropId,
        drops.map((d) => d.drop.id),
      ),
    )
    .orderBy(asc(payrolls.claimAfter), asc(payrolls.shard));
  const periods = await periodsOf(db, rows);
  const today = new Date().toISOString().slice(0, 10);
  return drops.map(({ drop, organizationId }) => {
    const mine = rows.flatMap((r, i) =>
      r.payroll.dropId === drop.id ? [{ ...periods[i]!, shard: r.payroll.shard ?? 0 }] : [],
    );
    const claimed = mine.reduce((n, p) => n + BigInt(p.claimedAmount), 0n);
    const unclaimed = mine.reduce((n, p) => n + BigInt(p.unclaimedAmount), 0n);
    return {
      id: drop.id,
      organizationId,
      accountId: drop.accountId,
      label: drop.label,
      unit: drop.unit,
      schedule: drop.schedule as RewardDrop["schedule"],
      recipients: drop.recipientCount,
      total: drop.total,
      claimedAmount: claimed.toString(),
      unclaimedAmount: unclaimed.toString(),
      nextUnlock: mine.find((p) => p.payday > today)?.payday ?? null,
      fundingTransactionId: drop.fundingTransactionId,
      createdAt: drop.createdAt.toISOString(),
      payrolls: mine,
    };
  });
}

export async function organizationDrops(
  db: Db,
  organizationId: string,
  userId: string,
): Promise<RewardDrop[]> {
  await requireReader(db, organizationId, userId);
  const drops = await db
    .select({ drop: rewardDrops, organizationId: accounts.organizationId })
    .from(rewardDrops)
    .innerJoin(accounts, eq(accounts.id, rewardDrops.accountId))
    .where(eq(accounts.organizationId, organizationId))
    .orderBy(desc(rewardDrops.createdAt), rewardDrops.id);
  return (await dropsWithPayrolls(db, drops)).map(({ payrolls: _, ...drop }) => drop);
}

export async function dropDetail(
  db: Db,
  dropId: string,
  userId: string,
): Promise<RewardDropDetail> {
  const [found] = await db
    .select({ drop: rewardDrops, organizationId: accounts.organizationId })
    .from(rewardDrops)
    .innerJoin(accounts, and(eq(accounts.id, rewardDrops.accountId)))
    .where(eq(rewardDrops.id, dropId));
  if (!found) throw apiError(404, "DROP_NOT_FOUND", "There is no such drop.");
  try {
    await requireReader(db, found.organizationId, userId);
  } catch {
    throw apiError(404, "DROP_NOT_FOUND", "There is no such drop.");
  }
  const [detail] = await dropsWithPayrolls(db, [found]);
  return detail!;
}
