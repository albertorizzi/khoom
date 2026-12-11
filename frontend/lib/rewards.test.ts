import type { DropPayroll, MyClaim, TransactionSummary, TreasuryAccount } from "@khoom/model";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/network/errors";
import {
  claimedShare,
  csvLinesAt,
  csvRowCount,
  decimalsNote,
  dropAssets,
  dropBlocker,
  dropDepositsTotal,
  dropReclaimHref,
  everyText,
  groupText,
  linesAtFault,
  myDrops,
  nextUnlockText,
  payrollCount,
  pendingDrops,
  recipientsText,
  rewardClaims,
  scheduleText,
  unlockDates,
  unlockGroups,
} from "./rewards";

const TOKEN = `${"b".repeat(56)}55534443`; // "USDC"
const ADDRESS =
  "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";

describe("schedule", () => {
  it("unlocks on the same day of the month, or the month's last day", () => {
    expect(unlockDates({ firstUnlock: "2027-01-31", unlocks: 3, everyMonths: 1 })).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
    ]);
    expect(unlockDates({ firstUnlock: "2027-11-15", unlocks: 3, everyMonths: 6 })).toEqual([
      "2027-11-15",
      "2028-05-15",
      "2028-11-15",
    ]);
    expect(unlockDates({ firstUnlock: "2027-02-30", unlocks: 2, everyMonths: 3 })).toEqual([]);
  });

  it("says a schedule in one line", () => {
    expect(scheduleText({ firstUnlock: "2027-01-01", unlocks: 1, everyMonths: 1 })).toMatch(
      /^Once, on /,
    );
    expect(scheduleText({ firstUnlock: "2027-01-01", unlocks: 4, everyMonths: 3 })).toMatch(
      /^4 unlocks every 3 months, .+ → .+/,
    );
    expect(everyText(1)).toBe("every month");
    expect(everyText(12)).toBe("every year");
  });
});

describe("the CSV", () => {
  it("counts recipients, a header line aside", () => {
    expect(csvRowCount("")).toBe(0);
    expect(csvRowCount(`address,amount\n${ADDRESS},1\n\n${ADDRESS},2\n`)).toBe(2);
    expect(csvRowCount(`${ADDRESS};1,5\r\n${ADDRESS};2`)).toBe(2);
  });

  it("shows the lines the API named, numbered as in the file", () => {
    const text = "address,amount\nfirst,1\n\nthird,x";
    expect(csvLinesAt(text, [2, 4, 9])).toEqual([
      { line: 2, text: "first,1" },
      { line: 4, text: "third,x" },
      { line: 9, text: "" },
    ]);
    expect(csvLinesAt(text, [2, 4], 1)).toHaveLength(1);
  });

  it("reads the lines at fault from the API's refusal only", () => {
    const refusal = new ApiRequestError(400, "INVALID_CSV", "See lines 2, 4.", undefined, [2, 4]);
    expect(linesAtFault(refusal)).toEqual([2, 4]);
    expect(linesAtFault(new ApiRequestError(422, "INSUFFICIENT_TREASURY_FUNDS"))).toEqual([]);
    expect(linesAtFault(new Error("no"))).toEqual([]);
  });
});

describe("treasuries and assets", () => {
  const key = "ab".repeat(28);
  const account = (over: Partial<TreasuryAccount> = {}) =>
    ({
      status: "active",
      settings: { signers: [{ chain: "cardano", key }], threshold: 1 },
      ...over,
    }) as unknown as TreasuryAccount;
  const mine = [{ chain: "cardano" as const, key }];

  it("says why a drop cannot start", () => {
    expect(dropBlocker([account()], true, mine)).toBeNull();
    expect(dropBlocker([account()], false, mine)).toMatch(/admin/);
    expect(dropBlocker([], true, mine)).toMatch(/no active one/);
    expect(dropBlocker([account()], true, [])).toMatch(/signs for none/);
  });

  it("offers ADA, then the tokens the treasury holds", () => {
    expect(dropAssets(undefined)).toEqual(["lovelace"]);
    expect(
      dropAssets([
        { unit: TOKEN, quantity: "10" },
        { unit: "lovelace", quantity: "5000000" },
        { unit: `${"c".repeat(56)}41`, quantity: "0" },
      ]),
    ).toEqual(["lovelace", TOKEN]);
  });
});

describe("a drop's review", () => {
  const summary = {
    unit: "lovelace",
    decimals: 6,
    depositPerPayroll: "1500000",
    unlocks: [
      { date: "2027-01-01", total: "10", payrolls: 2 },
      { date: "2027-04-01", total: "10", payrolls: 2 },
    ],
  };

  it("counts payrolls and their deposits", () => {
    expect(payrollCount(summary)).toBe(4);
    expect(dropDepositsTotal(summary)).toBe("6000000");
  });

  it("says how a token's amounts were read", () => {
    expect(decimalsNote(summary)).toBeNull();
    expect(decimalsNote({ unit: TOKEN, decimals: 0 })).toMatch(/whole units/);
    expect(decimalsNote({ unit: TOKEN, decimals: 6 })).toMatch(/6 decimals/);
  });
});

describe("drops", () => {
  it("keeps the drop proposals under way, newest first", () => {
    const tx = (over: Partial<TransactionSummary>) => over as TransactionSummary;
    const list = pendingDrops([
      tx({
        id: "a",
        kind: "reward_funding",
        status: "awaiting_approvals",
        createdAt: "2027-01-01",
      }),
      tx({ id: "b", kind: "reward_funding", status: "confirmed", createdAt: "2027-01-03" }),
      tx({ id: "c", kind: "payroll_funding", status: "submitted", createdAt: "2027-01-04" }),
      tx({ id: "d", kind: "reward_funding", status: "submitted", createdAt: "2027-01-02" }),
    ]);
    expect(list.map((one) => one.id)).toEqual(["d", "a"]);
  });

  it("reads a drop's progress", () => {
    expect(claimedShare({ claimedAmount: "1", total: "3" })).toBeCloseTo(0.333);
    expect(claimedShare({ claimedAmount: "0", total: "0" })).toBe(0);
    expect(nextUnlockText({ nextUnlock: null })).toBe("Every date unlocked");
    expect(nextUnlockText({ nextUnlock: "2027-01-01" })).toMatch(/^Next unlock /);
    expect(recipientsText(1)).toBe("1 recipient");
    expect(recipientsText(1200)).toBe("1,200 recipients");
    expect(groupText(1, 3)).toBe("Group 2 of 3");
  });

  it("links a drop payroll's reclaim, its id encoded", () => {
    expect(dropReclaimHref("o", "d", `${"a".repeat(64)}#1`)).toBe(
      `/o/o/rewards/d/reclaim/${"a".repeat(64)}%231`,
    );
  });
});

describe("unlockGroups", () => {
  const payroll = (over: Partial<DropPayroll>): DropPayroll => ({
    id: `${"a".repeat(64)}#0`,
    organizationId: "00000000-0000-4000-8000-0000000000aa",
    accountId: "00000000-0000-4000-8000-0000000000bb",
    label: "Q1",
    payday: "2027-01-01",
    claimAfter: "2027-01-01T00:00:00.000Z",
    unit: "lovelace",
    status: "open",
    leafCount: 500,
    claimedCount: 100,
    claimedAmount: "100",
    unclaimedAmount: "400",
    liveUtxo: `${"c".repeat(64)}#0`,
    fundingTransactionId: null,
    pendingReclaimId: null,
    shard: 0,
    ...over,
  });
  const before = Date.parse("2026-12-01T00:00:00Z");
  const after = Date.parse("2027-02-01T00:00:00Z");

  it("adds up each date's groups, dates in order and groups by number", () => {
    const groups = unlockGroups(
      [
        payroll({ id: `${"a".repeat(64)}#3`, payday: "2027-04-01", shard: 1 }),
        payroll({ id: `${"a".repeat(64)}#1`, shard: 1, leafCount: 20, claimedCount: 0 }),
        payroll({ id: `${"a".repeat(64)}#0` }),
        payroll({ id: `${"a".repeat(64)}#2`, payday: "2027-04-01" }),
      ],
      after,
    );
    expect(groups.map((one) => one.date)).toEqual(["2027-01-01", "2027-04-01"]);
    const [first] = groups;
    expect(first?.payrolls.map((one) => one.shard)).toEqual([0, 1]);
    expect(first?.leafCount).toBe(520);
    expect(first?.claimedCount).toBe(100);
    expect(first?.claimedAmount).toBe("200");
    expect(first?.unclaimedAmount).toBe("800");
  });

  it("takes a date's state from its groups", () => {
    const state = (list: Partial<DropPayroll>[], now = after) =>
      unlockGroups(
        list.map((over, i) => payroll({ id: `${"a".repeat(64)}#${i}`, shard: i, ...over })),
        now,
      )[0]?.state;
    expect(state([{}, {}], before)).toBe("upcoming");
    expect(state([{}, { status: "emptied" }])).toBe("open");
    expect(state([{ pendingReclaimId: "00000000-0000-4000-8000-0000000000cc" }, {}])).toBe(
      "reclaiming",
    );
    expect(state([{ status: "emptied" }, { status: "emptied" }])).toBe("emptied");
    expect(state([{ status: "emptied" }, { status: "reclaimed" }])).toBe("reclaimed");
  });
});

describe("a recipient's rewards", () => {
  const DROP = "00000000-0000-4000-8000-0000000000d1";
  const claim = (over: Partial<MyClaim>): MyClaim => ({
    payrollId: `${"a".repeat(64)}#0`,
    source: "reward",
    dropId: DROP,
    organization: { id: "00000000-0000-4000-8000-000000000001", name: "Acme" },
    label: "Q1 contributors",
    payday: "2027-01-01",
    claimAfter: "2027-01-01T00:00:00.000Z",
    unit: "lovelace",
    amount: "1000000",
    address: ADDRESS,
    state: "claimable",
    claimTransactionId: null,
    txHash: null,
    ...over,
  });

  it("keeps rewards only", () => {
    expect(rewardClaims([claim({}), claim({ source: "salary", dropId: null })])).toHaveLength(1);
  });

  it("gathers tranches by drop: claimed, claimable, locked and the next unlock", () => {
    const [drop, other] = myDrops([
      claim({ payday: "2027-01-01", state: "claimed" }),
      claim({ payday: "2027-04-01", state: "in_flight" }),
      claim({ payday: "2027-10-01", state: "upcoming" }),
      claim({ payday: "2027-07-01", state: "upcoming" }),
      claim({ source: "salary", dropId: null }),
      claim({
        dropId: "00000000-0000-4000-8000-0000000000d2",
        label: "Bounty",
        state: "upcoming",
        payday: "2027-02-01",
      }),
    ]);
    expect(drop).toMatchObject({
      dropId: DROP,
      label: "Q1 contributors",
      total: "4000000",
      claimed: "1000000",
      claimable: "1000000",
      locked: "2000000",
      dates: 4,
      nextUnlock: "2027-07-01",
    });
    // Nothing to claim: after the drop that has something.
    expect(other).toMatchObject({ label: "Bounty", claimable: "0", nextUnlock: "2027-02-01" });
  });
});
