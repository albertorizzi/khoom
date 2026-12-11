// How reward drops read on screen (docs/REWARDS-PLAN.md §5): the unlock dates of a schedule, the
// lines of a CSV the API pointed at, a drop's payrolls gathered by unlock date, and a recipient's
// rewards gathered by drop. Pure, so the dates, the totals and the grouping are tested without a
// page.

import type {
  AssetAmount,
  Chain,
  DropPayroll,
  DropSchedule,
  MyClaim,
  RewardDrop,
  RewardFundingSummary,
  TransactionSummary,
  TreasuryAccount,
} from "@khoom/model";
import {
  isPayDate,
  type PeriodState,
  paydayText,
  payrollSegment,
  periodState,
  runTreasuries,
} from "@/lib/payroll";
import { isTerminal } from "@/lib/transactions";
import { ApiRequestError } from "@/network/errors";

// ------------------------------------------------------------------ schedule

/** A drop unlocks 1 to 24 times (one payroll output per date, at most 24 per drop). */
export const MAX_UNLOCKS = 24;

/** How far apart unlocks are, in months. */
export const UNLOCK_INTERVALS = [
  1, 3, 6, 12,
] as const satisfies readonly DropSchedule["everyMonths"][];

/** Quick picks of the unlocks field when vesting. */
export const UNLOCK_PICKS = [4, 12, 24] as const;

/** "every month", "every 3 months", "every year". */
export function everyText(months: number): string {
  if (months === 1) return "every month";
  if (months === 12) return "every year";
  return `every ${months} months`;
}

/**
 * The unlock dates of a schedule, as the backend computes them (`unlockDates` in
 * `@khoom/off-chain`): `everyMonths` apart from the first, on the same day of the month or on
 * the month's last day when it is shorter. Empty when the first date is not a date.
 */
export function unlockDates(schedule: DropSchedule): string[] {
  if (!isPayDate(schedule.firstUnlock)) return [];
  const [y, m, d] = schedule.firstUnlock.split("-").map(Number) as [number, number, number];
  const days: string[] = [];
  for (let k = 0; k < schedule.unlocks; k++) {
    const month = m - 1 + k * schedule.everyMonths;
    const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
    days.push(new Date(Date.UTC(y, month, Math.min(d, lastDay))).toISOString().slice(0, 10));
  }
  return days;
}

/** "Once, on 1 Jan 2027", or "12 unlocks every 3 months, 1 Jan 2027 → 1 Oct 2029". */
export function scheduleText(schedule: DropSchedule): string {
  const dates = unlockDates(schedule);
  if (dates.length === 0) return "";
  const first = paydayText(dates[0] as string);
  if (dates.length === 1) return `Once, on ${first}`;
  const last = paydayText(dates[dates.length - 1] as string);
  return `${dates.length} unlocks ${everyText(schedule.everyMonths)}, ${first} → ${last}`;
}

// ------------------------------------------------------------------ the CSV

/** The API's limit on the CSV's text (`RewardFundingRequest.csv`). */
export const MAX_CSV_LENGTH = 2_000_000;

/** The CSV's lines, numbered from 1 as the API numbers them. */
const linesOf = (text: string) => text.split(/\r?\n/);

/**
 * About how many recipients a CSV holds: its non-blank lines, less a first line that names no
 * address (a header). The API reads it properly; this is what the form shows before.
 */
export function csvRowCount(text: string): number {
  const lines = linesOf(text)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return 0;
  return /addr(_test)?1/.test(lines[0] as string) ? lines.length : lines.length - 1;
}

/** The text of some of the CSV's lines, for showing the ones the API refused. */
export function csvLinesAt(
  text: string,
  lines: readonly number[],
  limit = 10,
): { line: number; text: string }[] {
  const all = linesOf(text);
  return lines.slice(0, limit).map((line) => ({ line, text: all[line - 1] ?? "" }));
}

/** The CSV lines a refusal of the API points at, or an empty list. */
export const linesAtFault = (error: unknown): readonly number[] =>
  error instanceof ApiRequestError ? (error.lines ?? []) : [];

// ------------------------------------------------------------------ treasuries and assets

/** The treasuries this user can fund a drop from: as for a payroll run. */
export const dropTreasuries = runTreasuries;

/** Why "New drop" cannot start, or null when at least one treasury can fund it. */
export function dropBlocker(
  accounts: readonly Pick<TreasuryAccount, "status" | "settings">[],
  isAdmin: boolean,
  wallets: readonly { chain: Chain; key: string }[] | undefined,
): string | null {
  if (!isAdmin) return "Only an admin can fund a reward drop.";
  if (!accounts.some((account) => account.status === "active")) {
    return "A drop is paid from a treasury, and this organization has no active one yet.";
  }
  if (dropTreasuries(accounts, isAdmin, wallets).length === 0) {
    return "A drop is proposed from a Cardano wallet that signs for the treasury paying it, and yours signs for none of them.";
  }
  return null;
}

/** What a drop can be paid in: ADA, then every token the treasury has available, by unit. */
export function dropAssets(available: readonly AssetAmount[] | undefined): string[] {
  const tokens = (available ?? [])
    .filter((one) => one.unit !== "lovelace" && BigInt(one.quantity) > 0n)
    .map((one) => one.unit)
    .sort();
  return ["lovelace", ...new Set(tokens)];
}

// ------------------------------------------------------------------ a drop's review

/** The payroll outputs a drop creates: one per unlock date and group of recipients. */
export const payrollCount = (summary: Pick<RewardFundingSummary, "unlocks">) =>
  summary.unlocks.reduce((sum, unlock) => sum + unlock.payrolls, 0);

/** The ADA locked with every payroll of a drop, all together, in lovelace. */
export const dropDepositsTotal = (
  summary: Pick<RewardFundingSummary, "unlocks" | "depositPerPayroll">,
) => (BigInt(summary.depositPerPayroll) * BigInt(payrollCount(summary))).toString();

/**
 * How the CSV's amounts were read, for a token: with the decimals Khoom knows for it, or as
 * whole base units. Null for ADA, which everyone reads the same way.
 */
export function decimalsNote(summary: Pick<RewardFundingSummary, "unit" | "decimals">) {
  if (summary.unit === "lovelace") return null;
  return summary.decimals === 0
    ? "Amounts were read as whole units of the token, the way it is counted on chain."
    : `Amounts were read with ${summary.decimals} decimals, this token's own.`;
}

// ------------------------------------------------------------------ drops

/** Reward drop proposals still under way: the drops shown as "Funding pending". */
export const pendingDrops = (transactions: readonly TransactionSummary[]) =>
  transactions
    .filter((one) => one.kind === "reward_funding" && !isTerminal(one.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** How much of a drop was claimed, 0 to 1. */
export function claimedShare(drop: Pick<RewardDrop, "claimedAmount" | "total">): number {
  const total = BigInt(drop.total);
  if (total === 0n) return 0;
  return Number((BigInt(drop.claimedAmount) * 1000n) / total) / 1000;
}

/** "Next unlock 1 Jan 2027", or "Every date unlocked". */
export const nextUnlockText = (drop: Pick<RewardDrop, "nextUnlock">) =>
  drop.nextUnlock ? `Next unlock ${paydayText(drop.nextUnlock)}` : "Every date unlocked";

/** "1 recipient", "1,200 recipients". */
export const recipientsText = (count: number) =>
  `${count.toLocaleString("en")} recipient${count === 1 ? "" : "s"}`;

/** One unlock date of a drop, its payrolls (one per group of recipients) taken together. */
export type UnlockGroup = {
  date: string;
  claimAfter: string;
  /** By group. */
  payrolls: DropPayroll[];
  leafCount: number;
  claimedCount: number;
  claimedAmount: string;
  unclaimedAmount: string;
  state: PeriodState;
};

/**
 * Where an unlock date stands, from its payrolls': being taken back or claiming as soon as one
 * of them is; all claimed only when every one is; otherwise taken back.
 */
function groupState(states: readonly PeriodState[]): PeriodState {
  for (const state of ["reclaiming", "open", "upcoming"] as const) {
    if (states.includes(state)) return state;
  }
  return states.every((state) => state === "emptied") ? "emptied" : "reclaimed";
}

/** A drop's payrolls by unlock date, oldest first, each date's groups in order. */
export function unlockGroups(payrolls: readonly DropPayroll[], now: number): UnlockGroup[] {
  const byDate = new Map<string, DropPayroll[]>();
  for (const payroll of payrolls) {
    const list = byDate.get(payroll.payday) ?? [];
    list.push(payroll);
    byDate.set(payroll.payday, list);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      list.sort((a, b) => a.shard - b.shard);
      let claimed = 0n;
      let unclaimed = 0n;
      for (const one of list) {
        claimed += BigInt(one.claimedAmount);
        unclaimed += BigInt(one.unclaimedAmount);
      }
      return {
        date,
        claimAfter: (list[0] as DropPayroll).claimAfter,
        payrolls: list,
        leafCount: list.reduce((sum, one) => sum + one.leafCount, 0),
        claimedCount: list.reduce((sum, one) => sum + one.claimedCount, 0),
        claimedAmount: claimed.toString(),
        unclaimedAmount: unclaimed.toString(),
        state: groupState(list.map((one) => periodState(one, now))),
      };
    });
}

/** "Group 2 of 3": recipients are split in groups, each its own payroll at every date. */
export const groupText = (shard: number, groups: number) => `Group ${shard + 1} of ${groups}`;

// ------------------------------------------------------------------ a recipient's rewards

/** The caller's reward tranches, out of every claim. */
export const rewardClaims = (claims: readonly MyClaim[]) =>
  claims.filter((claim) => claim.source === "reward");

/** One drop as its recipient sees it: every tranche of theirs, and where they stand. */
export type MyDrop = {
  key: string;
  dropId: string | null;
  label: string;
  organization: MyClaim["organization"];
  unit: string;
  /** In the asset's smallest unit, over every tranche. */
  total: string;
  claimed: string;
  /** Unlocked and not claimed yet. */
  claimable: string;
  /** Not unlocked yet. */
  locked: string;
  /** Its unlock dates that pay the user. */
  dates: number;
  /** The next date still locked, or null. */
  nextUnlock: string | null;
};

/**
 * Reward tranches gathered by drop (and asset, should a drop ever list two), the drops with
 * something to claim first, then by their next unlock, then by name.
 */
export function myDrops(claims: readonly MyClaim[]): MyDrop[] {
  const drops = new Map<string, MyDrop>();
  const dates = new Map<string, Set<string>>();
  for (const claim of rewardClaims(claims)) {
    const key = `${claim.dropId ?? `${claim.organization.id}:${claim.label ?? ""}`}:${claim.unit}`;
    const drop = drops.get(key) ?? {
      key,
      dropId: claim.dropId,
      label: claim.label ?? "Reward",
      organization: claim.organization,
      unit: claim.unit,
      total: "0",
      claimed: "0",
      claimable: "0",
      locked: "0",
      dates: 0,
      nextUnlock: null,
    };
    const amount = BigInt(claim.amount);
    const add = (field: "total" | "claimed" | "claimable" | "locked") => {
      drop[field] = (BigInt(drop[field]) + amount).toString();
    };
    add("total");
    if (claim.state === "claimed") add("claimed");
    if (claim.state === "claimable" || claim.state === "in_flight") add("claimable");
    if (claim.state === "upcoming") {
      add("locked");
      if (drop.nextUnlock === null || claim.payday < drop.nextUnlock)
        drop.nextUnlock = claim.payday;
    }
    const days = dates.get(key) ?? new Set<string>();
    days.add(claim.payday);
    dates.set(key, days);
    drop.dates = days.size;
    drops.set(key, drop);
  }
  return [...drops.values()].sort(
    (a, b) =>
      Number(b.claimable !== "0") - Number(a.claimable !== "0") ||
      (a.nextUnlock ?? "9999").localeCompare(b.nextUnlock ?? "9999") ||
      a.label.localeCompare(b.label),
  );
}

// ------------------------------------------------------------------ links

export const rewardsHref = (organizationId: string) => `/o/${organizationId}/rewards`;

export const newDropHref = (organizationId: string) => `/o/${organizationId}/rewards/new`;

export const dropHref = (organizationId: string, dropId: string) =>
  `/o/${organizationId}/rewards/${dropId}`;

/** "Take back unclaimed" of one payroll of a drop. The payroll id holds a `#`. */
export const dropReclaimHref = (organizationId: string, dropId: string, payrollId: string) =>
  `${dropHref(organizationId, dropId)}/reclaim/${payrollSegment(payrollId)}`;

/** The signed-in wallet's rewards, in every organization. */
export const MY_REWARDS_HREF = "/rewards";
