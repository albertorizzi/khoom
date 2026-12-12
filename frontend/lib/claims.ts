// How an employee's salaries and a recipient's rewards read on screen, from `GET /api/me/claims`
// (docs/PAYROLL-PLAN.md §7.2, docs/REWARDS-PLAN.md §2.5). Pure, so the grouping, the dates and
// the countdown are tested without a page.

import type { MyClaim } from "@khoom/model";
import type { AssetFormat } from "@/lib/assets";

/** The four groups of the salary page, in the order they are shown. */
export const CLAIM_GROUPS = ["claimable", "upcoming", "claimed", "reclaimed"] as const;
export type ClaimGroup = (typeof CLAIM_GROUPS)[number];

export const CLAIM_GROUP_TITLE: Record<ClaimGroup, string> = {
  claimable: "Claimable now",
  upcoming: "Upcoming",
  claimed: "Claimed",
  reclaimed: "Taken back by the company",
};

/** Which group a salary is in. One being claimed is still "claimable now" until it lands. */
export function claimGroup(claim: Pick<MyClaim, "state">): ClaimGroup {
  switch (claim.state) {
    case "claimable":
    case "in_flight":
      return "claimable";
    case "upcoming":
      return "upcoming";
    case "claimed":
      return "claimed";
    case "reclaimed":
      return "reclaimed";
  }
}

const byPayday = (a: MyClaim, b: MyClaim) =>
  a.payday.localeCompare(b.payday) || a.payrollId.localeCompare(b.payrollId);

/**
 * Salaries grouped. What is still to come reads oldest first (the next to claim on top); the
 * history newest first.
 */
export function groupClaims(claims: readonly MyClaim[]): Record<ClaimGroup, MyClaim[]> {
  const groups: Record<ClaimGroup, MyClaim[]> = {
    claimable: [],
    upcoming: [],
    claimed: [],
    reclaimed: [],
  };
  for (const claim of claims) groups[claimGroup(claim)].push(claim);
  groups.claimable.sort(byPayday);
  groups.upcoming.sort(byPayday);
  groups.claimed.sort((a, b) => byPayday(b, a));
  groups.reclaimed.sort((a, b) => byPayday(b, a));
  return groups;
}

/** The caller's own claim is being signed or confirmed: the panel resumes it. */
export const ownClaimUnderWay = (claim: Pick<MyClaim, "state" | "claimTransactionId">) =>
  claim.claimTransactionId !== null && (claim.state === "in_flight" || claim.state === "claimable");

/** A colleague's claim holds the payroll right now: asking means waiting for it. */
export const heldByColleague = (claim: Pick<MyClaim, "state" | "claimTransactionId">) =>
  claim.state === "in_flight" && claim.claimTransactionId === null;

/** The salary as a person reads it: `2,500.00 ADA`, `50.00 tUSDM`. */
export const claimAmount = (claim: Pick<MyClaim, "unit" | "amount">, format: AssetFormat) =>
  format.amount({ unit: claim.unit, quantity: claim.amount });

/** Whether it is a reward drop's tranche rather than a month of salary. */
export const isReward = (claim: Pick<MyClaim, "source">) => claim.source === "reward";

/** "salary" or "reward": what the claim panel and the rows call it. */
export const claimNoun = (claim: Pick<MyClaim, "source">) =>
  isReward(claim) ? "reward" : "salary";

/** The name of a claim: the run's or the drop's label when it has one. */
export const claimTitle = (claim: Pick<MyClaim, "label" | "source">) =>
  claim.label ?? (isReward(claim) ? "Reward" : "Salary");

/** What opens the claim: a salary's payday, a reward's unlock date. */
export const claimDayLabel = (claim: Pick<MyClaim, "source">) =>
  isReward(claim) ? "Unlocks" : "Payday";

/** Whoever else may hold the same payroll: a colleague, or another recipient of the drop. */
export const claimOthers = (claim: Pick<MyClaim, "source">) =>
  isReward(claim) ? "another recipient" : "a colleague";

const payday = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

/** A payday, `YYYY-MM-DD` read in UTC like the contract does: `1 Jan 2027`. */
export const paydayText = (day: string) => payday.format(new Date(`${day}T00:00:00Z`));

const DAY_MS = 86_400_000;

/** How far a payday is, in whole days: "today", "tomorrow", "in 12 days". */
export function paydayDistance(claimAfter: string, now: number): string {
  const days = Math.ceil((Date.parse(claimAfter) - now) / DAY_MS);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

/** A wait in minutes and seconds: `4:05`. Never negative. */
export function countdownText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * A few seconds after the moment the API gave in `retryAfter`: the other claim's window ends
 * then, and asking right on it would find it not freed yet.
 */
export const RETRY_GRACE_MS = 3_000;

/** When to ask again after `CLAIM_IN_FLIGHT`, in epoch ms, or null when the API said nothing. */
export function retryAt(retryAfter: string | undefined): number | null {
  if (!retryAfter) return null;
  const at = Date.parse(retryAfter);
  return Number.isNaN(at) ? null : at + RETRY_GRACE_MS;
}

// ------------------------------------------------------------------ what a claim costs

/** The network fee a claim usually costs, paid by the wallet that claims. */
export const CLAIM_FEE_LOVELACE = 500_000n;
/** Collateral the wallet must show to run the contract: held, not spent. */
export const CLAIM_COLLATERAL_LOVELACE = 5_000_000n;
/** The ADA a token payout carries, from the claiming wallet to the payout address. */
export const TOKEN_PAYOUT_LOVELACE = 1_400_000n;

/** About what a wallet should hold to claim this salary, in lovelace. */
export const claimNeeds = (unit: string) =>
  CLAIM_FEE_LOVELACE +
  CLAIM_COLLATERAL_LOVELACE +
  (unit === "lovelace" ? 0n : TOKEN_PAYOUT_LOVELACE);

/** Whether a wallet balance, in lovelace, looks too small to claim. Null when unknown. */
export function walletLooksShort(balanceLovelace: string | null, unit: string): boolean | null {
  if (balanceLovelace === null || !/^\d+$/.test(balanceLovelace)) return null;
  return BigInt(balanceLovelace) < claimNeeds(unit);
}
