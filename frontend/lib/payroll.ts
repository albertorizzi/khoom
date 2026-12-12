// How the admin's payroll pages read (docs/PAYROLL-PLAN.md §7.1): who can be paid in a run,
// which assets salaries are in, the paydays a run will have, where a period stands and the
// links between the pages. Pure, so the grouping, the dates and the totals are tested without
// a page.

import type {
  Chain,
  Member,
  PayrollFee,
  PayrollFundingSummary,
  PayrollPeriod,
  TransactionSummary,
  TreasuryAccount,
} from "@khoom/model";
import type { AssetFormat } from "@/lib/assets";
import { isTerminal } from "@/lib/transactions";
import { proposeBlocker } from "@/lib/treasury";

// ------------------------------------------------------------------ employees

/** The organization's employees, by name. */
export const employeesOf = (members: readonly Member[]) =>
  members
    .filter((member) => member.roles.isEmployee)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

/** The assets salaries are paid in, ADA first, then by unit. What a run can be paid in. */
export function salaryAssets(members: readonly Member[]): string[] {
  const units = new Set<string>();
  for (const member of employeesOf(members)) if (member.salary) units.add(member.salary.unit);
  return [...units].sort(
    (a, b) => Number(b === "lovelace") - Number(a === "lovelace") || a.localeCompare(b),
  );
}

/** Why an employee cannot be in a run in this asset, or null when they can. */
export type RunExclusion = "no-payout-address" | "no-salary" | "other-asset";

export function runExclusion(
  member: Pick<Member, "payoutAddress" | "salary">,
  unit: string,
): RunExclusion | null {
  if (!member.payoutAddress) return "no-payout-address";
  if (!member.salary) return "no-salary";
  if (member.salary.unit !== unit) return "other-asset";
  return null;
}

export const RUN_EXCLUSION_SENTENCE: Record<RunExclusion, string> = {
  "no-payout-address": "No payout address yet",
  "no-salary": "No salary set",
  "other-asset": "Paid in another asset: run it separately",
};

/** The employees a run in `unit` can pay, and the others with the reason, both by name. */
export function runCandidates(members: readonly Member[], unit: string) {
  const eligible: Member[] = [];
  const excluded: { member: Member; reason: RunExclusion }[] = [];
  for (const member of employeesOf(members)) {
    const reason = runExclusion(member, unit);
    if (reason) excluded.push({ member, reason });
    else eligible.push(member);
  }
  return { eligible, excluded };
}

/** What the ticked employees are paid each month together, in `unit`'s smallest unit. */
export function monthlyTotal(members: readonly Member[], unit: string): string {
  let total = 0n;
  for (const member of members) {
    if (member.salary?.unit === unit) total += BigInt(member.salary.quantity);
  }
  return total.toString();
}

/** `quantity × months`, as the smallest unit. */
export const timesMonths = (quantity: string, months: number) =>
  (BigInt(quantity) * BigInt(months)).toString();

// ------------------------------------------------------------------ treasuries

/**
 * The treasuries this user can fund a run from: the ones they could propose a payment from
 * (an admin whose Cardano key signs for it, `proposeBlocker`).
 */
export const runTreasuries = <T extends Pick<TreasuryAccount, "status" | "settings">>(
  accounts: readonly T[],
  isAdmin: boolean,
  wallets: readonly { chain: Chain; key: string }[] | undefined,
) => accounts.filter((account) => proposeBlocker({ isAdmin, account, wallets }) === null);

/** Why "New run" cannot start, or null when at least one treasury can fund it. */
export function runBlocker(
  accounts: readonly Pick<TreasuryAccount, "status" | "settings">[],
  isAdmin: boolean,
  wallets: readonly { chain: Chain; key: string }[] | undefined,
): string | null {
  if (!isAdmin) return "Only an admin can fund a payroll run.";
  if (!accounts.some((account) => account.status === "active")) {
    return "A run is paid from a treasury, and this organization has no active one yet.";
  }
  if (runTreasuries(accounts, isAdmin, wallets).length === 0) {
    return "A run is proposed from a Cardano wallet that signs for the treasury paying it, and yours signs for none of them.";
  }
  return null;
}

// ------------------------------------------------------------------ paydays

/** The quick picks of the months field. A run pays 1 to 12 months. */
export const MONTH_PICKS = [1, 3, 6, 12] as const;
export const MAX_MONTHS = 12;

/** Today in UTC, `YYYY-MM-DD`: the earliest first payday the API accepts. */
export const todayUtc = (now: number) => new Date(now).toISOString().slice(0, 10);

const PAY_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether a typed date is a real `YYYY-MM-DD` day. */
export function isPayDate(value: string): boolean {
  const match = PAY_DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * The paydays of a run, as the backend schedules them (`monthlySchedule`): the same day of each
 * following month, or that month's last day when it is shorter. A run from 31 Jan pays on
 * 28/29 Feb, then 31 Mar.
 */
export function runPaydays(firstPayday: string, months: number): string[] {
  if (!isPayDate(firstPayday)) return [];
  const [y, m, d] = firstPayday.split("-").map(Number) as [number, number, number];
  const days: string[] = [];
  for (let i = 0; i < months; i++) {
    const month = m - 1 + i;
    const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
    days.push(new Date(Date.UTC(y, month, Math.min(d, lastDay))).toISOString().slice(0, 10));
  }
  return days;
}

const payday = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

/** A payday, read in UTC like the contract does: `1 Jan 2027`. */
export const paydayText = (day: string) => payday.format(new Date(`${day}T00:00:00Z`));

/** "11 Dec 2026", or "11 Dec 2026 → 11 Nov 2027" for several. */
export function paydaysRange(days: readonly string[]): string {
  if (days.length === 0) return "";
  const first = paydayText(days[0] as string);
  if (days.length === 1) return first;
  return `${first} → ${paydayText(days[days.length - 1] as string)}`;
}

export const monthsText = (months: number) => (months === 1 ? "1 month" : `${months} months`);

// ------------------------------------------------------------------ a run's review

/** The ADA locked with every payroll UTxO of a run, all months together. */
export const depositsTotal = (
  summary: Pick<PayrollFundingSummary, "depositPerPayroll" | "paydays">,
) => timesMonths(summary.depositPerPayroll, summary.paydays.length);

/** "35% off for prepaying 12 months", or null when there is no discount. */
export function discountLine(fee: Pick<PayrollFee, "discount">, months: number): string | null {
  if (fee.discount === 0) return null;
  return `${fee.discount}% off for prepaying ${monthsText(months)}`;
}

/** The discount a number of months would get, as the backend prices it (PAYROLL-PLAN §2.4). */
export const discountFor = (months: number) => (months >= 12 ? 35 : months >= 6 ? 20 : 0);

/** A run's name: its label, or "Payroll". */
export const runTitle = (summary: Pick<PayrollFundingSummary, "label">) =>
  summary.label ?? "Payroll";

// ------------------------------------------------------------------ periods

/**
 * Where a month of payroll stands, as the list shows it:
 * - `upcoming`: funded, before payday;
 * - `open`: payday came, employees are claiming;
 * - `reclaiming`: a proposal to take it back is under way;
 * - `emptied`: everyone claimed; `reclaimed`: the treasury took the rest back.
 */
export type PeriodState = "upcoming" | "open" | "reclaiming" | "emptied" | "reclaimed";

export function periodState(
  period: Pick<PayrollPeriod, "status" | "claimAfter" | "pendingReclaimId">,
  now: number,
): PeriodState {
  if (period.status === "emptied") return "emptied";
  if (period.status === "reclaimed") return "reclaimed";
  if (period.pendingReclaimId) return "reclaiming";
  return Date.parse(period.claimAfter) > now ? "upcoming" : "open";
}

export const PERIOD_STATE_LABEL: Record<PeriodState, string> = {
  upcoming: "Upcoming",
  open: "Claiming",
  reclaiming: "Being taken back",
  emptied: "All claimed",
  reclaimed: "Taken back",
};

/** Whether "Take back unclaimed" makes sense: something is left and nobody is taking it yet. */
export const canReclaim = (period: Pick<PayrollPeriod, "status" | "pendingReclaimId">) =>
  period.status === "open" && period.pendingReclaimId === null;

/** "3 / 5". */
export const claimedLine = (period: Pick<PayrollPeriod, "claimedCount" | "leafCount">) =>
  `${period.claimedCount} / ${period.leafCount}`;

/** The name of a month of payroll: the run's label, or "Payroll". */
export const periodTitle = (period: Pick<PayrollPeriod, "label">) => period.label ?? "Payroll";

/** What is still in it, as a person reads it. */
export const unclaimedText = (
  period: Pick<PayrollPeriod, "unit" | "unclaimedAmount">,
  format: AssetFormat,
) => format.amount({ unit: period.unit, quantity: period.unclaimedAmount });

/** Payroll funding proposals still under way: the runs shown as "Funding pending". */
export const pendingRuns = (transactions: readonly TransactionSummary[]) =>
  transactions
    .filter((one) => one.kind === "payroll_funding" && !isTerminal(one.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

// ------------------------------------------------------------------ links

/** A payroll id is `<txHash>#<index>`: the `#` would start a fragment in a URL. */
export const payrollSegment = (payrollId: string) => encodeURIComponent(payrollId);

/** The payroll id back from its URL segment, whether the router decoded it or not. */
export function payrollIdFromSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export const payrollHref = (organizationId: string) => `/o/${organizationId}/payroll`;

export const newRunHref = (organizationId: string) => `/o/${organizationId}/payroll/new`;

export const periodHref = (organizationId: string, payrollId: string) =>
  `/o/${organizationId}/payroll/${payrollSegment(payrollId)}`;

export const reclaimHref = (organizationId: string, payrollId: string) =>
  `${periodHref(organizationId, payrollId)}/reclaim`;

/**
 * The asset the Khoom fee of a run or a drop in `assetUnit` is paid in, among `feeUnits` (the
 * server's, ADA first): the one picked when the server still prices it, else the payouts' own
 * asset when priced, else the first, ADA. Undefined when the server charges no fee: the request
 * then leaves it out.
 */
export function feeUnitFor(
  feeUnits: readonly string[],
  assetUnit: string,
  picked: string | null,
): string | undefined {
  if (picked && feeUnits.includes(picked)) return picked;
  if (feeUnits.includes(assetUnit)) return assetUnit;
  return feeUnits[0];
}
