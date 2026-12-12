// What happens when, as money: the salaries and reward tranches a person receives, and the
// payrolls and reward unlocks an organization pays out. Every date here is a payday or an
// unlock date, `YYYY-MM-DD` read in UTC like the contract reads it, so the calendar works on
// those strings and never on local time: a payday on the 1st is the 1st everywhere.
//
// Nothing is projected. A month appears because a payroll run or a drop created it on chain:
// a run of twelve months is twelve real payrolls, each with its own date. Pure, so the grid,
// the grouping and the totals are tested without a page.

import type { MyClaim, PayrollPeriod, RewardDrop, RewardDropDetail } from "@khoom/model";
import { CLAIM_GROUP_TITLE, claimGroup, claimTitle, isReward } from "@/lib/claims";
import {
  PERIOD_STATE_LABEL,
  type PeriodState,
  periodHref,
  periodState,
  periodTitle,
  todayUtc,
} from "@/lib/payroll";
import { dropHref, MY_REWARDS_HREF, unlockDates, unlockGroups } from "@/lib/rewards";

/** `in`: money that comes to the person. `out`: money the organization pays. */
export type CalendarDirection = "in" | "out";

export type CalendarEvent = {
  id: string;
  /** `YYYY-MM-DD`, UTC. */
  date: string;
  direction: CalendarDirection;
  kind: "salary" | "reward" | "payroll" | "drop";
  title: string;
  /** The organization, or who it pays: "Acme", "4 employees". */
  detail: string;
  unit: string;
  /** In the asset's smallest unit; null when not known yet. */
  quantity: string | null;
  status: string;
  /** Settled: claimed, all claimed, taken back. Shown muted. */
  settled: boolean;
  /** Waits on the person: a salary or a reward they can claim now. */
  actionable: boolean;
  href: string;
};

// ------------------------------------------------------------------ events

/** A person's salaries and reward tranches, in every organization: money in. */
export function claimEvents(claims: readonly MyClaim[]): CalendarEvent[] {
  return claims.map((claim) => {
    const group = claimGroup(claim);
    return {
      id: `claim:${claim.payrollId}`,
      date: claim.payday,
      direction: "in",
      kind: isReward(claim) ? "reward" : "salary",
      title: claimTitle(claim),
      detail: claim.organization.name,
      unit: claim.unit,
      quantity: claim.amount,
      status: CLAIM_GROUP_TITLE[group],
      settled: group === "claimed" || group === "reclaimed",
      actionable: group === "claimable",
      href: isReward(claim) ? MY_REWARDS_HREF : `/o/${claim.organization.id}/salary`,
    };
  });
}

const settledState = (state: PeriodState) => state === "emptied" || state === "reclaimed";

const peopleText = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** An organization's months of payroll: what each payday pays out to its employees. */
export function payrollEvents(
  organizationId: string,
  periods: readonly PayrollPeriod[],
  now: number,
): CalendarEvent[] {
  return periods.map((period) => {
    const state = periodState(period, now);
    return {
      id: `payroll:${period.id}`,
      date: period.payday,
      direction: "out",
      kind: "payroll",
      title: periodTitle(period),
      detail: peopleText(period.leafCount, "employee"),
      unit: period.unit,
      quantity: (BigInt(period.claimedAmount) + BigInt(period.unclaimedAmount)).toString(),
      status: PERIOD_STATE_LABEL[state],
      settled: settledState(state),
      actionable: false,
      href: periodHref(organizationId, period.id),
    };
  });
}

/**
 * A drop's unlock dates. With its detail, each date carries what it pays and where it stands;
 * without it (still loading), the dates of the schedule, with the amount only when there is a
 * single unlock, the whole drop.
 */
export function dropEvents(
  organizationId: string,
  drop: RewardDrop,
  detail: RewardDropDetail | undefined,
  now: number,
): CalendarEvent[] {
  const base = {
    direction: "out" as const,
    kind: "drop" as const,
    title: drop.label,
    detail: peopleText(drop.recipients, "recipient"),
    unit: drop.unit,
    actionable: false,
    href: dropHref(organizationId, drop.id),
  };
  const of = (index: number, count: number) => (count > 1 ? ` · ${index + 1} of ${count}` : "");

  if (detail) {
    const groups = unlockGroups(detail.payrolls, now);
    return groups.map((group, index) => ({
      ...base,
      id: `drop:${drop.id}:${group.date}`,
      date: group.date,
      detail: `${base.detail}${of(index, groups.length)}`,
      quantity: (BigInt(group.claimedAmount) + BigInt(group.unclaimedAmount)).toString(),
      status: PERIOD_STATE_LABEL[group.state],
      settled: settledState(group.state),
    }));
  }

  const today = todayUtc(now);
  const dates = unlockDates(drop.schedule);
  return dates.map((date, index) => ({
    ...base,
    id: `drop:${drop.id}:${date}`,
    date,
    detail: `${base.detail}${of(index, dates.length)}`,
    quantity: dates.length === 1 ? drop.total : null,
    status: date > today ? PERIOD_STATE_LABEL.upcoming : PERIOD_STATE_LABEL.open,
    settled: false,
  }));
}

/** By date, then money in before money out, then by title. */
export const byDate = (a: CalendarEvent, b: CalendarEvent) =>
  a.date.localeCompare(b.date) ||
  (a.direction === b.direction ? 0 : a.direction === "in" ? -1 : 1) ||
  a.title.localeCompare(b.title) ||
  a.id.localeCompare(b.id);

/** The events of each date, for the grid. */
export function eventsByDate(events: readonly CalendarEvent[]): Map<string, CalendarEvent[]> {
  const map = new Map<string, CalendarEvent[]>();
  for (const event of [...events].sort(byDate)) {
    const list = map.get(event.date) ?? [];
    list.push(event);
    map.set(event.date, list);
  }
  return map;
}

// ------------------------------------------------------------------ the agenda

export type AgendaDay = { date: string; events: CalendarEvent[] };

export type Agenda = {
  /** Past dates still waiting on the person: a salary nobody claimed yet. */
  waiting: CalendarEvent[];
  /** Today and later, by date. */
  days: AgendaDay[];
  /** Days left out by `limit`. */
  more: number;
};

/** What is coming, by date, from today; what is already due and still waits, on top. */
export function agenda(events: readonly CalendarEvent[], today: string, limit = 6): Agenda {
  const sorted = [...events].sort(byDate);
  const waiting = sorted.filter((event) => event.date < today && event.actionable);
  const all: AgendaDay[] = [];
  for (const event of sorted) {
    if (event.date < today) continue;
    const last = all[all.length - 1];
    if (last && last.date === event.date) last.events.push(event);
    else all.push({ date: event.date, events: [event] });
  }
  return { waiting, days: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}

const DAY_MS = 86_400_000;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

/** "Today", "Tomorrow", "In 5 days", "In 3 weeks", "In 4 months". */
export function relativeDay(date: string, today: string): string {
  const days = Math.round(dayNumber(date) - dayNumber(today));
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days < 0) return `${-days} days ago`;
  if (days < 14) return `In ${days} days`;
  if (days < 60) return `In ${Math.round(days / 7)} weeks`;
  return `In ${Math.round(days / 30.44)} months`;
}

// ------------------------------------------------------------------ the month

/** `YYYY-MM` of a date. */
export const monthOf = (date: string) => date.slice(0, 7);

/** The month `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/**
 * The weeks of a month for a grid that starts on Monday: whole weeks, the days of the months
 * around it included, so every row has seven dates.
 */
export function monthGrid(month: string): string[][] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  const weeks: string[][] = [];
  for (let i = 0; i < cells; i++) {
    const date = new Date(Date.UTC(y, m - 1, 1 - lead + i)).toISOString().slice(0, 10);
    if (i % 7 === 0) weeks.push([]);
    (weeks[weeks.length - 1] as string[]).push(date);
  }
  return weeks;
}

const monthName = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "December 2026". */
export const monthText = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`));

const dayName = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "Tue 15 Dec". */
export const dayText = (date: string) => dayName.format(new Date(`${date}T00:00:00Z`));

/** Monday first, two letters: what heads the grid's columns. */
export const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

// ------------------------------------------------------------------ totals

export type Totals = Record<CalendarDirection, { unit: string; quantity: string }[]>;

/**
 * What comes in and goes out, per asset: ADA and a stablecoin are never added together, there
 * is no honest price to add them with. Events whose amount is not known yet are left out.
 */
export function totals(events: readonly CalendarEvent[]): Totals {
  const sums: Record<CalendarDirection, Map<string, bigint>> = { in: new Map(), out: new Map() };
  for (const event of events) {
    if (event.quantity === null) continue;
    const map = sums[event.direction];
    map.set(event.unit, (map.get(event.unit) ?? 0n) + BigInt(event.quantity));
  }
  const list = (map: Map<string, bigint>) =>
    [...map.entries()]
      .sort(([a], [b]) => (a === "lovelace" ? -1 : b === "lovelace" ? 1 : a.localeCompare(b)))
      .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
  return { in: list(sums.in), out: list(sums.out) };
}

/** The events of one month. */
export const inMonth = (events: readonly CalendarEvent[], month: string) =>
  events.filter((event) => monthOf(event.date) === month);
