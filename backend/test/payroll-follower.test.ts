// Following payrolls on chain (PAYROLL-PLAN P6): a claim or a reclaim submitted with other tools
// spends a payroll UTxO Khoom did not build a transaction for. The follower finds the spender in
// the address's history, reads it from the indexer's outputs and records it like its own; when
// it cannot, it marks the payroll out of sync and Khoom stops building on it.
import {
  buildTrie,
  type IndexedTxUtxos,
  type IndexedUtxo,
  parseOutRef,
  payoutTag,
  payrollDatum,
  planBatch,
  serialiseHex,
  toBech32,
} from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { payrollEvents, payrollRemovedLeaves, payrolls } from "../src/db/schema.ts";
import { followPayrolls } from "../src/payroll/follower.ts";
import { loadPayrollStore } from "../src/payroll/store.ts";
import { MNEMONIC_B } from "./helpers/auth.ts";
import { employeeSession, fund, type Setup, SLOW, send, setup, wallet } from "./helpers/payroll.ts";

const EXTERNAL = "e1".repeat(32);

async function funded() {
  const s = await setup();
  const txHash = await fund(s);
  const thisMonth = `${txHash}#0`;
  const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
  if (!row) throw new Error("no payroll");
  const live = s.chain.utxos
    .get(row.address)
    ?.find((u) => `${u.input.txHash}#${u.input.outputIndex}` === thisMonth);
  if (!live) throw new Error("no live UTxO");
  return { s, fundingTx: txHash, thisMonth, row, live };
}

const asIndexed = (
  index: number,
  address: string,
  amount: UTxO["output"]["amount"],
  datum?: string,
): IndexedUtxo => ({
  output_index: index,
  address,
  amount,
  inline_datum: datum ?? null,
});

/** Puts `tx` on the fake indexer as the newest transaction at the payroll address, the live UTxO gone. */
function spendOnChain(
  s: Setup,
  address: string,
  live: UTxO,
  tx: IndexedTxUtxos,
  fundingTx: string,
  left: UTxO[] = [],
) {
  s.chain.txs.set(tx.hash, tx);
  s.chain.addressTxs.set(address, [tx.hash, fundingTx]);
  const others = (s.chain.utxos.get(address) ?? []).filter((u) => u !== live);
  s.chain.utxos.set(address, [...others, ...left]);
}

const claimOf = async (s: Setup, payrollId: string) => {
  const store = await loadPayrollStore(s.db, payrollId);
  const terms = store.state(payrollId)!.terms;
  const remaining = store.remaining(payrollId);
  const ann = remaining.find((p) => toBech32(p.beneficiary, 0) === wallet("a1"))!;
  const [planned] = await planBatch(await buildTrie(remaining), [ann]);
  return { ann, terms, rootAfter: planned!.rootAfter };
};

const claimPost = (s: Setup, payrollId: string, cookie: string, context: unknown) =>
  send(s.app, "POST", `/api/payrolls/${encodeURIComponent(payrollId)}/claims`, cookie, {
    wallet: context,
  });

describe("following payrolls on chain", SLOW, () => {
  it("records a claim made with another tool", async () => {
    const { s, fundingTx, thisMonth, row, live } = await funded();
    await using _ = s.harness;
    const { ann, terms, rootAfter } = await claimOf(s, thisMonth);
    const liveRef = parseOutRef(thisMonth);
    const left = BigInt(live.output.amount[0]!.quantity) - ann.amount;
    const tx: IndexedTxUtxos = {
      hash: EXTERNAL,
      inputs: [
        {
          tx_hash: liveRef.txHash,
          output_index: liveRef.index,
          address: row.address,
          amount: live.output.amount,
        },
      ],
      outputs: [
        asIndexed(
          0,
          wallet("a1"),
          [{ unit: "lovelace", quantity: ann.amount.toString() }],
          serialiseHex(payoutTag(liveRef)),
        ),
        asIndexed(
          1,
          row.address,
          [{ unit: "lovelace", quantity: left.toString() }],
          serialiseHex(payrollDatum(rootAfter, terms)),
        ),
      ],
    };
    const next: UTxO = {
      input: { txHash: EXTERNAL, outputIndex: 1 },
      output: {
        address: row.address,
        amount: tx.outputs[1]!.amount,
        plutusData: tx.outputs[1]!.inline_datum!,
      },
    };
    spendOnChain(s, row.address, live, tx, fundingTx, [next]);

    expect(await followPayrolls(s.db, s.chain)).toBe(1);
    const [after] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(after).toMatchObject({
      status: "open",
      liveUtxo: `${EXTERNAL}#1`,
      currentRoot: rootAfter,
      outOfSync: null,
    });
    const events = await s.db
      .select()
      .from(payrollEvents)
      .where(eq(payrollEvents.payrollId, thisMonth))
      .orderBy(payrollEvents.seq);
    expect(events.map((e) => e.kind)).toEqual(["created", "claimed"]);
    const removed = await s.db
      .select()
      .from(payrollRemovedLeaves)
      .where(eq(payrollRemovedLeaves.payrollId, thisMonth));
    expect(removed.map((r) => BigInt(r.amount))).toEqual([ann.amount]);

    // Nothing more to follow: the next pass records nothing.
    expect(await followPayrolls(s.db, s.chain)).toBe(0);
    // Ann already has her salary.
    const annSession = await employeeSession(s, "Ann", MNEMONIC_B);
    const res = await claimPost(s, thisMonth, annSession.cookie, annSession.wallet.context);
    expect(res.json()).toMatchObject({ code: "ALREADY_CLAIMED" });
  });

  it("records a reclaim made with another tool", async () => {
    const { s, fundingTx, thisMonth, row, live } = await funded();
    await using _ = s.harness;
    const liveRef = parseOutRef(thisMonth);
    const tx: IndexedTxUtxos = {
      hash: EXTERNAL,
      inputs: [
        {
          tx_hash: liveRef.txHash,
          output_index: liveRef.index,
          address: row.address,
          amount: live.output.amount,
        },
      ],
      outputs: [asIndexed(0, row.ownerAddress, live.output.amount)],
    };
    spendOnChain(s, row.address, live, tx, fundingTx);

    expect(await followPayrolls(s.db, s.chain)).toBe(1);
    const [after] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(after).toMatchObject({ status: "reclaimed", liveUtxo: null, outOfSync: null });
  });

  it("marks a payroll out of sync when it cannot find what spent it", async () => {
    const { s, thisMonth, row, live } = await funded();
    await using _ = s.harness;
    s.chain.utxos.set(
      row.address,
      (s.chain.utxos.get(row.address) ?? []).filter((u) => u !== live),
    );

    expect(await followPayrolls(s.db, s.chain)).toBe(0);
    const [after] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(after?.outOfSync).toMatch(/no transaction spending/);
    expect(after?.liveUtxo).toBe(thisMonth);

    const ann = await employeeSession(s, "Ann", MNEMONIC_B);
    const res = await claimPost(s, thisMonth, ann.cookie, ann.wallet.context);
    expect(res.json()).toMatchObject({ code: "PAYROLL_OUT_OF_SYNC" });
    const reclaim = await send(
      s.app,
      "POST",
      `/api/accounts/${s.account.id}/transactions/preview`,
      s.cookie,
      {
        kind: "reclaim",
        request: { payrollId: thisMonth },
      },
    );
    expect(reclaim.json()).toMatchObject({ code: "PAYROLL_OUT_OF_SYNC" });
  });

  it("waits while the indexer has not seen the payroll's creation", async () => {
    const { s, fundingTx, thisMonth, row, live } = await funded();
    await using _ = s.harness;
    s.chain.statuses.delete(fundingTx);
    s.chain.utxos.set(
      row.address,
      (s.chain.utxos.get(row.address) ?? []).filter((u) => u !== live),
    );
    expect(await followPayrolls(s.db, s.chain)).toBe(0);
    const [after] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(after?.outOfSync).toBeNull();
  });
});
