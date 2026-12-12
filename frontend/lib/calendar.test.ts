import type { MyClaim, PayrollPeriod, RewardDrop } from "@khoom/model";
import { describe, expect, it } from "vitest";
import {
  agenda,
  type CalendarEvent,
  claimEvents,
  dropEvents,
  eventsByDate,
  inMonth,
  monthGrid,
  payrollEvents,
  relativeDay,
  shiftMonth,
  totals,
} from "./calendar";

const ORG = "00000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-12T10:00:00Z");

const claim = (over: Partial<MyClaim>): MyClaim => ({
  payrollId: `${"a".repeat(64)}#0`,
  source: "salary",
  dropId: null,
  organization: { id: ORG, name: "Acme" },
  label: null,
  payday: "2027-01-01",
  claimAfter: "2027-01-01T00:00:00.000Z",
  unit: "lovelace",
  amount: "2500000000",
  address: "addr_test1",
  state: "upcoming",
  claimTransactionId: null,
  txHash: null,
  ...over,
});

const period = (over: Partial<PayrollPeriod>): PayrollPeriod => ({
  id: `${"b".repeat(64)}#0`,
  organizationId: ORG,
  accountId: ORG,
  label: "Salaries 2027",
  payday: "2027-01-01",
  claimAfter: "2027-01-01T00:00:00.000Z",
  unit: "lovelace",
  status: "open",
  leafCount: 3,
  claimedCount: 1,
  claimedAmount: "1000000",
  unclaimedAmount: "2000000",
  liveUtxo: null,
  fundingTransactionId: null,
  pendingReclaimId: null,
  ...over,
});

const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e",
  date: "2026-12-12",
  direction: "in",
  kind: "salary",
  title: "Salary",
  detail: "Acme",
  unit: "lovelace",
  quantity: "1",
  status: "Upcoming",
  settled: false,
  actionable: false,
  href: "/",
  ...over,
});

describe("claimEvents", () => {
  it("makes money in, linked to the salary page or my rewards", () => {
    const [salary, reward] = claimEvents([
      claim({ state: "claimable" }),
      claim({ payrollId: "c#0", source: "reward", label: "Q1", state: "claimed" }),
    ]);
    expect(salary).toMatchObject({
      direction: "in",
      kind: "salary",
      title: "Salary",
      detail: "Acme",
      quantity: "2500000000",
      actionable: true,
      settled: false,
      href: `/o/${ORG}/salary`,
    });
    expect(reward).toMatchObject({
      kind: "reward",
      title: "Q1",
      actionable: false,
      settled: true,
      href: "/rewards",
    });
  });
});

describe("payrollEvents", () => {
  it("pays out the whole month, claimed and unclaimed", () => {
    const [one] = payrollEvents(ORG, [period({})], NOW);
    expect(one).toMatchObject({
      direction: "out",
      quantity: "3000000",
      detail: "3 employees",
      status: "Upcoming",
      settled: false,
    });
  });

  it("is settled once everyone claimed", () => {
    const [one] = payrollEvents(ORG, [period({ status: "emptied", leafCount: 1 })], NOW);
    expect(one).toMatchObject({ settled: true, detail: "1 employee", status: "All claimed" });
  });
});

describe("dropEvents", () => {
  const drop: RewardDrop = {
    id: "00000000-0000-4000-8000-0000000000d1",
    organizationId: ORG,
    accountId: ORG,
    label: "Contributors",
    unit: "lovelace",
    schedule: { firstUnlock: "2027-01-31", unlocks: 3, everyMonths: 1 },
    recipients: 2,
    total: "900",
    claimedAmount: "0",
    unclaimedAmount: "900",
    nextUnlock: "2027-01-31",
    fundingTransactionId: ORG,
    createdAt: "2026-12-01T00:00:00.000Z",
  };

  it("reads the schedule before the detail arrives, with no amount per unlock", () => {
    const events = dropEvents(ORG, drop, undefined, NOW);
    expect(events.map((one) => one.date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(events.map((one) => one.quantity)).toEqual([null, null, null]);
    expect(events[1]?.detail).toBe("2 recipients · 2 of 3");
  });

  it("carries the whole drop when it unlocks once", () => {
    const once = { ...drop, schedule: { ...drop.schedule, unlocks: 1 } };
    const [only] = dropEvents(ORG, once, undefined, NOW);
    expect(only).toMatchObject({ quantity: "900", detail: "2 recipients" });
  });

  it("sums each date's groups from the detail", () => {
    const payroll = (payday: string, shard: number) => ({
      ...period({ payday, claimAfter: `${payday}T00:00:00.000Z` }),
      id: `${payday}#${shard}`,
      shard,
    });
    const detail = {
      ...drop,
      payrolls: [payroll("2027-01-31", 0), payroll("2027-01-31", 1), payroll("2027-02-28", 0)],
    };
    const events = dropEvents(ORG, drop, detail as never, NOW);
    expect(events.map((one) => [one.date, one.quantity])).toEqual([
      ["2027-01-31", "6000000"],
      ["2027-02-28", "3000000"],
    ]);
  });
});

describe("agenda", () => {
  const events = [
    event({ id: "old-claimed", date: "2026-11-01", settled: true }),
    event({ id: "old-waiting", date: "2026-11-01", actionable: true }),
    event({ id: "today-out", date: "2026-12-12", direction: "out" }),
    event({ id: "today-in", date: "2026-12-12" }),
    event({ id: "jan", date: "2027-01-01" }),
    event({ id: "feb", date: "2027-02-01" }),
  ];

  it("puts what still waits on top and groups the rest by date, money in first", () => {
    const result = agenda(events, "2026-12-12");
    expect(result.waiting.map((one) => one.id)).toEqual(["old-waiting"]);
    expect(result.days.map((day) => [day.date, day.events.map((one) => one.id)])).toEqual([
      ["2026-12-12", ["today-in", "today-out"]],
      ["2027-01-01", ["jan"]],
      ["2027-02-01", ["feb"]],
    ]);
    expect(result.more).toBe(0);
  });

  it("counts the days left out by the limit", () => {
    const result = agenda(events, "2026-12-12", 1);
    expect(result.days).toHaveLength(1);
    expect(result.more).toBe(2);
  });
});

describe("the month", () => {
  it("fills whole weeks from Monday", () => {
    const weeks = monthGrid("2026-12");
    expect(weeks[0]?.[0]).toBe("2026-11-30");
    expect(weeks.at(-1)?.at(-1)).toBe("2027-01-03");
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks).toHaveLength(5);
  });

  it("starts on the 1st when the month starts on a Monday", () => {
    expect(monthGrid("2027-02")[0]?.[0]).toBe("2027-02-01");
    expect(monthGrid("2027-02")).toHaveLength(4);
  });

  it("moves across years", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 13)).toBe("2028-01");
  });

  it("keeps the events of one month", () => {
    const list = [event({ id: "a", date: "2026-12-31" }), event({ id: "b", date: "2027-01-01" })];
    expect(inMonth(list, "2026-12").map((one) => one.id)).toEqual(["a"]);
    expect([...eventsByDate(list).keys()]).toEqual(["2026-12-31", "2027-01-01"]);
  });
});

describe("relativeDay", () => {
  it.each([
    ["2026-12-12", "Today"],
    ["2026-12-13", "Tomorrow"],
    ["2026-12-11", "Yesterday"],
    ["2026-12-01", "11 days ago"],
    ["2026-12-20", "In 8 days"],
    ["2027-01-01", "In 3 weeks"],
    ["2027-06-12", "In 6 months"],
  ])("%s → %s", (date, text) => {
    expect(relativeDay(date, "2026-12-12")).toBe(text);
  });
});

describe("totals", () => {
  it("sums per asset and direction, never across assets, ADA first", () => {
    const result = totals([
      event({ unit: "tok", quantity: "5" }),
      event({ unit: "lovelace", quantity: "2" }),
      event({ unit: "lovelace", quantity: "3" }),
      event({ direction: "out", unit: "tok", quantity: "7" }),
      event({ direction: "out", unit: "tok", quantity: null }),
    ]);
    expect(result).toEqual({
      in: [
        { unit: "lovelace", quantity: "5" },
        { unit: "tok", quantity: "5" },
      ],
      out: [{ unit: "tok", quantity: "7" }],
    });
  });
});
