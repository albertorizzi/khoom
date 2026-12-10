import { describe, expect, it } from "vitest";
import { payrollScript } from "../src/contracts.js";
import { serialiseHex } from "../src/plutus/data.js";
import {
  EMPTY_ROOT,
  buildTrie,
  claimRedeemer,
  monthlySchedule,
  payrollDatum,
  planBatch,
  rootOf,
  shard,
  total,
  validatePayouts,
  type Payout,
} from "../src/payroll/payroll.js";
import { BENEFICIARIES, TERMS } from "../src/vectors.js";

const addr = (i: number) => ({ payment: { type: "key" as const, hash: i.toString(16).padStart(2, "0").repeat(28) }, stake: null });

describe("payroll trie", () => {
  it("root does not depend on the order of the payouts", async () => {
    const a = rootOf(await buildTrie(BENEFICIARIES));
    const b = rootOf(await buildTrie([...BENEFICIARIES].reverse()));
    expect(a).toBe(b);
    expect(a).not.toBe(EMPTY_ROOT);
  });

  it("refuses duplicate beneficiaries and non-positive amounts", async () => {
    const dup = [BENEFICIARIES[0]!, { ...BENEFICIARIES[0]!, amount: 1n }];
    expect(validatePayouts(dup)[0]).toMatch(/twice/);
    expect(validatePayouts([{ beneficiary: addr(1), amount: 0n }])[0]).toMatch(/positive/);
    await expect(buildTrie(dup)).rejects.toThrow();
  });

  it("a batch is proven step by step and ends with the empty root", async () => {
    const trie = await buildTrie(BENEFICIARIES);
    const planned = await planBatch(trie, BENEFICIARIES);
    const roots = planned.map((p) => p.rootAfter);
    expect(new Set(roots).size).toBe(3);
    expect(roots[2]).toBe(EMPTY_ROOT);
    // Each intermediate root equals a fresh trie of what is left.
    expect(roots[0]).toBe(rootOf(await buildTrie(BENEFICIARIES.slice(1))));
    expect(roots[1]).toBe(rootOf(await buildTrie(BENEFICIARIES.slice(2))));
  });

  it("refuses to plan a claim with a wrong amount or an unknown beneficiary", async () => {
    const trie = await buildTrie(BENEFICIARIES);
    await expect(planBatch(trie, [{ ...BENEFICIARIES[0]!, amount: 1n }])).rejects.toThrow(/amount mismatch/);
    await expect(planBatch(trie, [{ beneficiary: addr(9), amount: 1n }])).rejects.toThrow(/no leaf/);
  });

  it("redeemer: payouts at 0..n-1, rest output at n", async () => {
    const planned = await planBatch(await buildTrie(BENEFICIARIES), BENEFICIARIES.slice(0, 2));
    const hex = serialiseHex(claimRedeemer(planned));
    // ClaimPayouts = constructor 0; the last field is rest_output = 2.
    expect(hex.startsWith("d8799f9f")).toBe(true);
    expect(hex.endsWith("ff02ff")).toBe(true);
  });

  it("datum has the 6 fields of PayrollDatum", () => {
    const hex = serialiseHex(payrollDatum("ab".repeat(32), TERMS));
    expect(hex.startsWith("d8799f5820" + "ab".repeat(32) + "4040")).toBe(true);
  });

  it("payroll script comes from the blueprint", () => {
    expect(payrollScript().hash).toMatch(/^[0-9a-f]{56}$/);
  });
});

describe("salary schedule", () => {
  const yearly = [
    { beneficiary: addr(1), total: 36_000_000_000n },
    { beneficiary: addr(2), total: 10_000_000_001n }, // does not divide by 12
  ];

  it("12 monthly UTxOs that add up exactly to the yearly total", () => {
    const periods = monthlySchedule(new Date(Date.UTC(2027, 0, 27)), 12, yearly);
    expect(periods).toHaveLength(12);
    expect(new Date(Number(periods[0]!.claimAfter)).toISOString()).toBe("2027-01-27T00:00:00.000Z");
    expect(new Date(Number(periods[11]!.claimAfter)).toISOString()).toBe("2027-12-27T00:00:00.000Z");
    for (const [i, y] of yearly.entries()) {
      const sum = periods.reduce((n, p) => n + p.payouts[i]!.amount, 0n);
      expect(sum).toBe(y.total);
    }
    expect(periods[0]!.payouts[0]!.amount).toBe(3_000_000_000n);
  });

  it("a schedule from the 31st pays on the last day of shorter months", () => {
    const periods = monthlySchedule(new Date(Date.UTC(2027, 0, 31)), 3, [{ beneficiary: addr(1), total: 3n }]);
    const days = periods.map((p) => new Date(Number(p.claimAfter)).toISOString().slice(0, 10));
    expect(days).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("shards keep every payout once and are stable", () => {
    const many: Payout[] = Array.from({ length: 50 }, (_, i) => ({ beneficiary: addr(i + 1), amount: BigInt(i + 1) }));
    const a = shard(many, 4);
    const b = shard([...many].reverse(), 4);
    expect(a.flat()).toHaveLength(50);
    expect(total(a.flat())).toBe(total(many));
    expect(a.map((s) => s.length)).toEqual(b.map((s) => s.length));
    expect(a.filter((s) => s.length > 0).length).toBeGreaterThan(1);
  });
});

