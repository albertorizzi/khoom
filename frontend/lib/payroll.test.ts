import type { Member, PayrollPeriod, TransactionSummary, TreasuryAccount } from "@khoom/model";
import { describe, expect, it } from "vitest";
import {
  canReclaim,
  claimedLine,
  depositsTotal,
  discountFor,
  discountLine,
  employeesOf,
  feeUnitFor,
  isPayDate,
  monthlyTotal,
  paydaysRange,
  payrollIdFromSegment,
  pendingRuns,
  periodHref,
  periodState,
  reclaimHref,
  runBlocker,
  runCandidates,
  runExclusion,
  runPaydays,
  runTreasuries,
  salaryAssets,
  timesMonths,
  todayUtc,
} from "./payroll";

const TOKEN = `${"b".repeat(56)}55534443`; // "USDC"

let next = 0;
const member = (over: Partial<Member> & { name?: string }): Member => {
  next += 1;
  const { name, ...rest } = over;
  return {
    id: `00000000-0000-4000-8000-${next.toString().padStart(12, "0")}`,
    organizationId: "00000000-0000-4000-8000-0000000000aa",
    userId: null,
    displayName: name ?? `Member ${next}`,
    roles: { isAdmin: false, isSigner: false, isEmployee: true },
    signer: null,
    payoutAddress: `addr_test1q${next}`,
    salary: { unit: "lovelace", quantity: "1000000000" },
    twitter: null,
    discord: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...rest,
  };
};

const period = (over: Partial<PayrollPeriod>): PayrollPeriod => ({
  id: `${"a".repeat(64)}#0`,
  organizationId: "00000000-0000-4000-8000-0000000000aa",
  accountId: "00000000-0000-4000-8000-0000000000bb",
  label: null,
  payday: "2027-01-01",
  claimAfter: "2027-01-01T00:00:00.000Z",
  unit: "lovelace",
  status: "open",
  leafCount: 5,
  claimedCount: 3,
  claimedAmount: "3000000000",
  unclaimedAmount: "2000000000",
  liveUtxo: `${"c".repeat(64)}#0`,
  fundingTransactionId: null,
  pendingReclaimId: null,
  ...over,
});

describe("employees and assets", () => {
  it("keeps employees only, by name", () => {
    const list = employeesOf([
      member({ name: "Zoe" }),
      member({ name: "Ann", roles: { isAdmin: true, isSigner: true, isEmployee: false } }),
      member({ name: "Bob" }),
    ]);
    expect(list.map((one) => one.displayName)).toEqual(["Bob", "Zoe"]);
  });

  it("lists salary assets once, ADA first", () => {
    const members = [
      member({ salary: { unit: TOKEN, quantity: "10" } }),
      member({}),
      member({ salary: null }),
      member({ salary: { unit: TOKEN, quantity: "20" } }),
    ];
    expect(salaryAssets(members)).toEqual(["lovelace", TOKEN]);
  });

  it("says why an employee cannot be in a run", () => {
    expect(runExclusion(member({ payoutAddress: null }), "lovelace")).toBe("no-payout-address");
    expect(runExclusion(member({ salary: null }), "lovelace")).toBe("no-salary");
    expect(runExclusion(member({}), TOKEN)).toBe("other-asset");
    expect(runExclusion(member({}), "lovelace")).toBeNull();
  });

  it("splits candidates from the others", () => {
    const ok = member({ name: "Ok" });
    const token = member({ name: "Token", salary: { unit: TOKEN, quantity: "5" } });
    const { eligible, excluded } = runCandidates([token, ok], "lovelace");
    expect(eligible).toEqual([ok]);
    expect(excluded).toEqual([{ member: token, reason: "other-asset" }]);
  });

  it("adds the monthly salaries of one asset exactly", () => {
    const members = [
      member({ salary: { unit: "lovelace", quantity: "9007199254740993" } }),
      member({ salary: { unit: "lovelace", quantity: "7" } }),
      member({ salary: { unit: TOKEN, quantity: "100" } }),
    ];
    expect(monthlyTotal(members, "lovelace")).toBe("9007199254741000");
    expect(timesMonths("9007199254741000", 12)).toBe("108086391056892000");
  });
});

describe("paydays", () => {
  it("reads today in UTC", () => {
    expect(todayUtc(Date.parse("2026-12-11T23:30:00-05:00"))).toBe("2026-12-12");
  });

  it("accepts real days only", () => {
    expect(isPayDate("2027-02-28")).toBe(true);
    expect(isPayDate("2027-02-29")).toBe(false);
    expect(isPayDate("2027-2-1")).toBe(false);
    expect(isPayDate("")).toBe(false);
  });

  it("pays the same day each month, clamped to the month's end", () => {
    expect(runPaydays("2027-01-31", 4)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    expect(runPaydays("2026-12-11", 2)).toEqual(["2026-12-11", "2027-01-11"]);
    expect(runPaydays("2028-01-30", 2)).toEqual(["2028-01-30", "2028-02-29"]);
    expect(runPaydays("nope", 3)).toEqual([]);
  });

  it("shows one payday or a range", () => {
    expect(paydaysRange([])).toBe("");
    expect(paydaysRange(["2027-01-01"])).not.toContain("→");
    expect(paydaysRange(["2027-01-01", "2027-02-01"])).toContain("→");
  });
});

describe("a run's review", () => {
  it("counts a deposit per month", () => {
    expect(depositsTotal({ depositPerPayroll: "1500000", paydays: ["a", "b", "c"] })).toBe(
      "4500000",
    );
  });

  it("prices prepaying like the backend", () => {
    expect([1, 5, 6, 11, 12].map(discountFor)).toEqual([0, 0, 20, 20, 35]);
    expect(discountLine({ discount: 0 }, 3)).toBeNull();
    expect(discountLine({ discount: 35 }, 12)).toBe("35% off for prepaying 12 months");
  });
});

describe("periods", () => {
  const now = Date.parse("2027-01-15T00:00:00Z");

  it("names where a period stands", () => {
    expect(periodState(period({ claimAfter: "2027-02-01T00:00:00Z" }), now)).toBe("upcoming");
    expect(periodState(period({}), now)).toBe("open");
    expect(
      periodState(period({ pendingReclaimId: "00000000-0000-4000-8000-000000000009" }), now),
    ).toBe("reclaiming");
    expect(periodState(period({ status: "emptied" }), now)).toBe("emptied");
    expect(periodState(period({ status: "reclaimed" }), now)).toBe("reclaimed");
  });

  it("offers a reclaim only when something is left and none is under way", () => {
    expect(canReclaim(period({}))).toBe(true);
    expect(canReclaim(period({ status: "emptied" }))).toBe(false);
    expect(canReclaim(period({ pendingReclaimId: "00000000-0000-4000-8000-000000000009" }))).toBe(
      false,
    );
  });

  it("counts claims", () => {
    expect(claimedLine(period({}))).toBe("3 / 5");
  });

  it("keeps the funding proposals still under way, newest first", () => {
    const tx = (over: Partial<TransactionSummary>) => ({ ...over }) as TransactionSummary;
    const list = pendingRuns([
      tx({ id: "a", kind: "payroll_funding", status: "confirmed", createdAt: "2027-01-03" }),
      tx({ id: "b", kind: "spend", status: "awaiting_approvals", createdAt: "2027-01-04" }),
      tx({
        id: "c",
        kind: "payroll_funding",
        status: "awaiting_approvals",
        createdAt: "2027-01-01",
      }),
      tx({ id: "d", kind: "payroll_funding", status: "submitted", createdAt: "2027-01-02" }),
    ]);
    expect(list.map((one) => one.id)).toEqual(["d", "c"]);
  });
});

describe("links", () => {
  const id = `${"a".repeat(64)}#3`;

  it("encodes the # of a payroll id", () => {
    expect(periodHref("org", id)).toBe(`/o/org/payroll/${"a".repeat(64)}%233`);
    expect(reclaimHref("org", id)).toBe(`/o/org/payroll/${"a".repeat(64)}%233/reclaim`);
  });

  it("reads the id back, decoded or not", () => {
    expect(payrollIdFromSegment(`${"a".repeat(64)}%233`)).toBe(id);
    expect(payrollIdFromSegment(id)).toBe(id);
    expect(payrollIdFromSegment("%E0%A4%A")).toBe("%E0%A4%A");
  });
});

describe("treasuries a run can come from", () => {
  const key = "ab".repeat(28);
  const account = (over: Partial<TreasuryAccount>) =>
    ({
      status: "active",
      settings: { signers: [{ chain: "cardano", key }], threshold: 1 },
      ...over,
    }) as unknown as TreasuryAccount;
  const mine = [{ chain: "cardano" as const, key }];

  it("keeps the active ones this admin signs for with Cardano", () => {
    const ok = account({});
    const other = account({
      settings: { signers: [{ chain: "cardano", key: "cd".repeat(28) }], threshold: 1 },
    } as Partial<TreasuryAccount>);
    const draft = account({ status: "creating" } as Partial<TreasuryAccount>);
    expect(runTreasuries([ok, other, draft], true, mine)).toEqual([ok]);
    expect(runTreasuries([ok], false, mine)).toEqual([]);
  });

  it("says why a run cannot start", () => {
    expect(runBlocker([account({})], true, mine)).toBeNull();
    expect(runBlocker([account({})], false, mine)).toMatch(/admin/);
    expect(runBlocker([], true, mine)).toMatch(/no active one/);
    expect(runBlocker([account({})], true, [])).toMatch(/signs for none/);
  });
});

describe("the asset of the Khoom fee", () => {
  const TUSDM = `${"11".repeat(28)}7455534d`;
  const OTHER = `${"22".repeat(28)}4f54`;
  it("is the one picked, else the payouts' asset when priced, else ADA", () => {
    const units = ["lovelace", TUSDM];
    expect(feeUnitFor(units, TUSDM, null)).toBe(TUSDM);
    expect(feeUnitFor(units, OTHER, null)).toBe("lovelace");
    expect(feeUnitFor(units, TUSDM, "lovelace")).toBe("lovelace");
    expect(feeUnitFor(units, "lovelace", OTHER)).toBe("lovelace");
    expect(feeUnitFor([], TUSDM, TUSDM)).toBeUndefined();
  });
});
