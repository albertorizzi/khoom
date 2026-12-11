// The payroll page's reads (docs/PAYROLL-PLAN.md §6.1, §7.1): an organization's payroll periods,
// newest payday first, and one period with its leaves. Admins and signers of the organization
// see them; a payroll is reached through the treasury that funded it, so an id from another
// organization answers 404 like one that does not exist.
import type { PayrollLeaf, PayrollPeriod, PayrollPeriodDetail } from "@khoom/model";
import { and, count, desc, eq, inArray, isNull, sql, sum } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import {
  accounts,
  members,
  payrollLeaves,
  payrollRemovedLeaves,
  payrolls,
  transactions,
} from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { requireMembership } from "../organizations/access.ts";
import { PENDING_STATUSES } from "../transactions/views.ts";

type PayrollRow = typeof payrolls.$inferSelect;

/** The payday a `claim_after` stands for: its date, UTC. */
export const paydayOf = (claimAfter: bigint) =>
  new Date(Number(claimAfter)).toISOString().slice(0, 10);
/** The asset unit a payroll pays in, `lovelace` for ADA. */
export const unitOf = (p: Pick<PayrollRow, "policyId" | "assetName">) =>
  p.policyId === "" ? "lovelace" : p.policyId + p.assetName;

const notFound = () => apiError(404, "PAYROLL_NOT_FOUND", "There is no such payroll.");

/** Admins and signers of the organization read its payroll. */
export async function requireReader(db: Db, organizationId: string, userId: string) {
  const { member } = await requireMembership(db, organizationId, userId);
  if (!member.isAdmin && !member.isSigner) {
    throw apiError(403, "NOT_AN_ADMIN", "Only admins and signers see the organization's payroll.");
  }
}

export async function periodsOf(
  db: Db,
  rows: { payroll: PayrollRow; organizationId: string; accountId: string }[],
): Promise<PayrollPeriod[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.payroll.id);
  const leaves = await db
    .select({ payrollId: payrollLeaves.payrollId, n: count(), total: sum(payrollLeaves.amount) })
    .from(payrollLeaves)
    .where(inArray(payrollLeaves.payrollId, ids))
    .groupBy(payrollLeaves.payrollId);
  const removed = await db
    .select({
      payrollId: payrollRemovedLeaves.payrollId,
      n: count(),
      total: sum(payrollRemovedLeaves.amount),
    })
    .from(payrollRemovedLeaves)
    .where(inArray(payrollRemovedLeaves.payrollId, ids))
    .groupBy(payrollRemovedLeaves.payrollId);
  const leavesOf = new Map(leaves.map((l) => [l.payrollId, l]));
  const removedOf = new Map(removed.map((r) => [r.payrollId, r]));

  const fundingHashes = [...new Set(ids.map((id) => id.split("#")[0] as string))];
  const fundings = await db
    .select({ id: transactions.id, txHash: transactions.txHash })
    .from(transactions)
    .where(
      and(
        inArray(transactions.kind, ["payroll_funding", "reward_funding"]),
        inArray(transactions.txHash, fundingHashes),
      ),
    );
  const fundingOf = new Map(fundings.map((f) => [f.txHash, f.id]));
  const reclaims = await db
    .select({
      id: transactions.id,
      payrollId: sql<string>`${transactions.intent}->'request'->>'payrollId'`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.kind, "reclaim"),
        inArray(transactions.status, [...PENDING_STATUSES]),
        inArray(sql`${transactions.intent}->'request'->>'payrollId'`, ids),
      ),
    );
  const reclaimOf = new Map(reclaims.map((r) => [r.payrollId, r.id]));

  return rows.map(({ payroll, organizationId, accountId }) => {
    const all = leavesOf.get(payroll.id);
    const gone = removedOf.get(payroll.id);
    const total = BigInt(all?.total ?? 0);
    const claimed = BigInt(gone?.total ?? 0);
    return {
      id: payroll.id,
      organizationId,
      accountId,
      label: payroll.label,
      payday: paydayOf(payroll.claimAfter),
      claimAfter: new Date(Number(payroll.claimAfter)).toISOString(),
      unit: unitOf(payroll),
      status: payroll.status as PayrollPeriod["status"],
      leafCount: all?.n ?? 0,
      claimedCount: gone?.n ?? 0,
      claimedAmount: claimed.toString(),
      unclaimedAmount: (total - claimed).toString(),
      liveUtxo: payroll.liveUtxo,
      fundingTransactionId: fundingOf.get(payroll.id.split("#")[0] as string) ?? null,
      pendingReclaimId: reclaimOf.get(payroll.id) ?? null,
    };
  });
}

/** The organization's payroll periods, newest payday first. */
export async function organizationPayrolls(
  db: Db,
  organizationId: string,
  userId: string,
): Promise<PayrollPeriod[]> {
  await requireReader(db, organizationId, userId);
  const rows = await db
    .select({ payroll: payrolls, organizationId: accounts.organizationId, accountId: accounts.id })
    .from(payrolls)
    .innerJoin(accounts, eq(accounts.id, payrolls.ownerAccount))
    // A drop's payrolls are on its own page, not among the months.
    .where(and(eq(accounts.organizationId, organizationId), isNull(payrolls.dropId)))
    .orderBy(desc(payrolls.claimAfter), payrolls.id);
  return periodsOf(db, rows);
}

/** One period with its leaves: who, where, how much, and the claim's transaction once paid. */
export async function payrollDetail(
  db: Db,
  payrollId: string,
  userId: string,
): Promise<PayrollPeriodDetail> {
  const [row] = await db
    .select({ payroll: payrolls, organizationId: accounts.organizationId, accountId: accounts.id })
    .from(payrolls)
    .innerJoin(accounts, eq(accounts.id, payrolls.ownerAccount))
    .where(eq(payrolls.id, payrollId));
  if (!row) throw notFound();
  try {
    await requireReader(db, row.organizationId, userId);
  } catch {
    throw notFound();
  }
  const [period] = await periodsOf(db, [row]);
  const leaves = await db
    .select({
      memberId: payrollLeaves.memberId,
      displayName: members.displayName,
      address: payrollLeaves.beneficiaryBech32,
      amount: payrollLeaves.amount,
      claimTxHash: payrollRemovedLeaves.txHash,
    })
    .from(payrollLeaves)
    .leftJoin(members, eq(members.id, payrollLeaves.memberId))
    .leftJoin(
      payrollRemovedLeaves,
      and(
        eq(payrollRemovedLeaves.payrollId, payrollLeaves.payrollId),
        eq(payrollRemovedLeaves.beneficiary, payrollLeaves.beneficiary),
      ),
    )
    .where(eq(payrollLeaves.payrollId, payrollId))
    .orderBy(members.displayName, payrollLeaves.beneficiaryBech32);
  return { ...(period as PayrollPeriod), leaves: leaves as PayrollLeaf[] };
}
