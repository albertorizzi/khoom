import { describe, expect, it } from "vitest";
import {
  PayrollStore,
  outRefId,
  parsePayrollEvent,
  serialisePayrollEvent,
  type PayrollEvent,
} from "../src/backend/payroll-store.js";
import { EMPTY_ROOT, buildTrie, planBatch, rootOf } from "../src/payroll/payroll.js";
import { BENEFICIARIES, TERMS } from "../src/vectors.js";

const ref = (b: string, index = 0) => ({ txHash: b.repeat(32), index });

async function created(): Promise<PayrollEvent> {
  const root = rootOf(await buildTrie(BENEFICIARIES));
  return { kind: "created", payrollId: outRefId(ref("01")), utxo: ref("01"), terms: TERMS, payouts: BENEFICIARIES, root, txHash: "01".repeat(32) };
}

async function rootWithout(n: number) {
  return rootOf(await buildTrie(BENEFICIARIES.slice(n)));
}

describe("payroll history store", () => {
  it("records claims, keeps removed keys, rebuilds the trie", async () => {
    const store = new PayrollStore();
    const c = await created();
    await store.append(c);
    await store.append({
      kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: ref("02"),
      claimed: [BENEFICIARIES[0]!], rootAfter: await rootWithout(1), txHash: "02".repeat(32),
    });
    const s = store.state(c.payrollId)!;
    expect(s.removed.map((r) => r.txHash)).toEqual(["02".repeat(32)]);
    expect(store.remaining(c.payrollId)).toEqual(BENEFICIARIES.slice(1));
    expect(store.byUtxo(ref("02"))?.payrollId).toBe(c.payrollId);

    // The rebuilt trie proves the next claim.
    const trie = await store.rebuild(c.payrollId);
    const [next] = await planBatch(trie, [BENEFICIARIES[1]!]);
    expect(next!.rootAfter).toBe(await rootWithout(2));
  });

  it("replays from persisted (JSON) events", async () => {
    const c = await created();
    const events: PayrollEvent[] = [
      c,
      { kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: null, claimed: BENEFICIARIES, rootAfter: EMPTY_ROOT, txHash: "03".repeat(32) },
    ];
    // bigint does not survive JSON.stringify: persist amounts as strings.
    const json = JSON.stringify(events, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
    const parsed = JSON.parse(json, (_, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
    const store = await PayrollStore.fromEvents(parsed);
    expect(store.state(c.payrollId)!.status).toBe("emptied");
    expect(store.remaining(c.payrollId)).toEqual([]);
  });

  it("rejects a claim with a root that does not match", async () => {
    const store = await PayrollStore.fromEvents([await created()]);
    await expect(store.append({
      kind: "claimed", payrollId: outRefId(ref("01")), spent: ref("01"), next: ref("02"),
      claimed: [BENEFICIARIES[0]!], rootAfter: "ab".repeat(32), txHash: "02".repeat(32),
    })).rejects.toThrow(/root after claim/);
  });

  it("rejects claiming the same leaf twice, and a stale UTxO", async () => {
    const c = await created();
    const store = await PayrollStore.fromEvents([c, {
      kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: ref("02"),
      claimed: [BENEFICIARIES[0]!], rootAfter: await rootWithout(1), txHash: "02".repeat(32),
    }]);
    await expect(store.append({
      kind: "claimed", payrollId: c.payrollId, spent: ref("02"), next: ref("03"),
      claimed: [BENEFICIARIES[0]!], rootAfter: await rootWithout(1), txHash: "03".repeat(32),
    })).rejects.toThrow(/not in the trie/);
    await expect(store.append({
      kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: ref("03"),
      claimed: [BENEFICIARIES[1]!], rootAfter: "00".repeat(32), txHash: "03".repeat(32),
    })).rejects.toThrow(/live UTxO/);
  });

  it("rejects a wrong amount and an inconsistent 'next'", async () => {
    const c = await created();
    const store = await PayrollStore.fromEvents([c]);
    await expect(store.append({
      kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: ref("02"),
      claimed: [{ ...BENEFICIARIES[0]!, amount: 1n }], rootAfter: await rootWithout(1), txHash: "02".repeat(32),
    })).rejects.toThrow(/amount mismatch/);
    await expect(store.append({
      kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: null,
      claimed: [BENEFICIARIES[0]!], rootAfter: await rootWithout(1), txHash: "02".repeat(32),
    })).rejects.toThrow(/continuing UTxO/);
  });

  it("rejects a 'created' event whose root does not match the leaves", async () => {
    const c = await created();
    await expect(PayrollStore.fromEvents([{ ...c, root: "ab".repeat(32) } as PayrollEvent])).rejects.toThrow(/does not match/);
  });

  it("closes on reclaim", async () => {
    const c = await created();
    const store = await PayrollStore.fromEvents([c, { kind: "reclaimed", payrollId: c.payrollId, spent: ref("01"), txHash: "09".repeat(32) }]);
    expect(store.state(c.payrollId)!.status).toBe("reclaimed");
    expect(store.state(c.payrollId)!.utxo).toBeNull();
  });

  it("stores events as JSON (bech32, integer strings, txHash#index) and replays them", async () => {
    const c = await created();
    const events: PayrollEvent[] = [
      c,
      {
        kind: "claimed", payrollId: c.payrollId, spent: ref("01"), next: ref("02", 1),
        claimed: [BENEFICIARIES[0]!], rootAfter: await rootWithout(1), txHash: "02".repeat(32),
      },
      { kind: "reclaimed", payrollId: c.payrollId, spent: ref("02", 1), txHash: "03".repeat(32) },
    ];
    const rows = events.map((e) => JSON.parse(JSON.stringify(serialisePayrollEvent(e, 0))));
    expect(rows[0].utxo).toBe(`${"01".repeat(32)}#0`);
    expect(rows[0].terms.claimAfter).toBe(TERMS.claimAfter.toString());
    expect(rows[0].payouts[0].beneficiary).toMatch(/^addr_test1/);
    expect(rows[1].next).toBe(`${"02".repeat(32)}#1`);
    expect(rows.map(parsePayrollEvent)).toEqual(events);
    const store = await PayrollStore.fromEvents(rows.map(parsePayrollEvent));
    expect(store.state(c.payrollId)!.status).toBe("reclaimed");
  });

  it("refuses a malformed stored event", async () => {
    const row = serialisePayrollEvent(await created(), 0);
    expect(() => parsePayrollEvent({ ...row, kind: "minted" })).toThrow(/unknown kind/);
    expect(() => parsePayrollEvent({ ...row, utxo: "01#0" })).toThrow(/bad utxo/);
    expect(() => parsePayrollEvent({ ...row, payouts: [{ beneficiary: row.payouts[0]!.beneficiary, amount: "1.5" }] })).toThrow(
      /bad payouts amount/,
    );
    expect(() => parsePayrollEvent(null)).toThrow(/not an object/);
  });
});
