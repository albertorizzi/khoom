import type { MyClaim } from "@khoom/model";
import { describe, expect, it } from "vitest";
import { assetFormat, BASE_UNITS } from "./assets";
import {
  claimAmount,
  claimDayLabel,
  claimGroup,
  claimNoun,
  claimOthers,
  claimTitle,
  countdownText,
  groupClaims,
  heldByColleague,
  ownClaimUnderWay,
  paydayDistance,
  RETRY_GRACE_MS,
  retryAt,
  walletLooksShort,
} from "./claims";

const claim = (over: Partial<MyClaim>): MyClaim => ({
  payrollId: `${"a".repeat(64)}#0`,
  source: "salary",
  dropId: null,
  organization: { id: "00000000-0000-4000-8000-000000000001", name: "Acme" },
  label: null,
  payday: "2027-01-01",
  claimAfter: "2027-01-01T00:00:00.000Z",
  unit: "lovelace",
  amount: "2500000000",
  address: "addr_test1qq",
  state: "claimable",
  claimTransactionId: null,
  txHash: null,
  ...over,
});

describe("groupClaims", () => {
  it("puts a claim being signed with the claimable ones, until it lands", () => {
    expect(claimGroup({ state: "in_flight" })).toBe("claimable");
    expect(claimGroup({ state: "claimable" })).toBe("claimable");
    expect(claimGroup({ state: "upcoming" })).toBe("upcoming");
    expect(claimGroup({ state: "claimed" })).toBe("claimed");
    expect(claimGroup({ state: "reclaimed" })).toBe("reclaimed");
  });

  it("orders what is to come oldest first and the history newest first", () => {
    const groups = groupClaims([
      claim({ payday: "2027-02-01", state: "claimable" }),
      claim({ payday: "2027-01-01", state: "in_flight" }),
      claim({ payday: "2027-04-01", state: "upcoming" }),
      claim({ payday: "2027-03-01", state: "upcoming" }),
      claim({ payday: "2026-11-01", state: "claimed" }),
      claim({ payday: "2026-12-01", state: "claimed" }),
      claim({ payday: "2026-10-01", state: "reclaimed" }),
    ]);
    expect(groups.claimable.map((one) => one.payday)).toEqual(["2027-01-01", "2027-02-01"]);
    expect(groups.upcoming.map((one) => one.payday)).toEqual(["2027-03-01", "2027-04-01"]);
    expect(groups.claimed.map((one) => one.payday)).toEqual(["2026-12-01", "2026-11-01"]);
    expect(groups.reclaimed).toHaveLength(1);
  });
});

describe("who holds the payroll", () => {
  it("resumes the caller's own claim", () => {
    expect(ownClaimUnderWay({ state: "in_flight", claimTransactionId: "t" })).toBe(true);
    expect(ownClaimUnderWay({ state: "claimable", claimTransactionId: "t" })).toBe(true);
    expect(ownClaimUnderWay({ state: "claimed", claimTransactionId: "t" })).toBe(false);
    expect(ownClaimUnderWay({ state: "in_flight", claimTransactionId: null })).toBe(false);
  });

  it("tells a colleague's claim from one's own", () => {
    expect(heldByColleague({ state: "in_flight", claimTransactionId: null })).toBe(true);
    expect(heldByColleague({ state: "in_flight", claimTransactionId: "t" })).toBe(false);
    expect(heldByColleague({ state: "claimable", claimTransactionId: null })).toBe(false);
  });
});

describe("amounts and dates", () => {
  it("reads ADA in ADA and a token by its name", () => {
    expect(claimAmount({ unit: "lovelace", amount: "2500000000" }, BASE_UNITS)).toMatch(
      /2,?500\.00 ADA/,
    );
    const usdm = `${"c".repeat(56)}5553444d`;
    expect(claimAmount({ unit: usdm, amount: "1200000000" }, assetFormat({ [usdm]: 6 }))).toMatch(
      /^1,?200\.00 USDM$/,
    );
    expect(claimAmount({ unit: usdm, amount: "1200" }, BASE_UNITS)).toMatch(/^1,?200 USDM$/);
  });

  it("counts whole days to a payday", () => {
    const payday = "2027-01-10T00:00:00.000Z";
    expect(paydayDistance(payday, Date.parse("2027-01-10T08:00:00Z"))).toBe("today");
    expect(paydayDistance(payday, Date.parse("2027-01-09T08:00:00Z"))).toBe("tomorrow");
    expect(paydayDistance(payday, Date.parse("2026-12-31T00:00:00Z"))).toBe("in 10 days");
  });

  it("counts down in minutes and seconds, never below zero", () => {
    expect(countdownText(245_000)).toBe("4:05");
    expect(countdownText(59_100)).toBe("1:00");
    expect(countdownText(-3)).toBe("0:00");
  });

  it("asks again a little after the time the API gave", () => {
    expect(retryAt("2027-01-01T00:10:00.000Z")).toBe(
      Date.parse("2027-01-01T00:10:00.000Z") + RETRY_GRACE_MS,
    );
    expect(retryAt(undefined)).toBeNull();
    expect(retryAt("soon")).toBeNull();
  });
});

describe("walletLooksShort", () => {
  it("wants fee and collateral for ADA, and the payout's ADA too for a token", () => {
    expect(walletLooksShort("5000000", "lovelace")).toBe(true);
    expect(walletLooksShort("5500000", "lovelace")).toBe(false);
    expect(walletLooksShort("6000000", `${"c".repeat(56)}00`)).toBe(true);
    expect(walletLooksShort("7000000", `${"c".repeat(56)}00`)).toBe(false);
    expect(walletLooksShort(null, "lovelace")).toBeNull();
  });
});

describe("salaries and rewards", () => {
  it("names a reward as such, and its drop", () => {
    const reward = claim({ source: "reward", label: "Q1 contributors" });
    expect(claimNoun(reward)).toBe("reward");
    expect(claimTitle(reward)).toBe("Q1 contributors");
    expect(claimTitle({ source: "reward", label: null })).toBe("Reward");
    expect(claimDayLabel(reward)).toBe("Unlocks");
    expect(claimOthers(reward)).toBe("another recipient");
  });

  it("keeps a salary's words", () => {
    const salary = claim({});
    expect(claimNoun(salary)).toBe("salary");
    expect(claimTitle(salary)).toBe("Salary");
    expect(claimDayLabel(salary)).toBe("Payday");
    expect(claimOthers(salary)).toBe("a colleague");
  });
});
