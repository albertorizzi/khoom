// Reading a payroll spend from the indexer's view of a transaction (`decodePayrollSpend`): the
// transactions are built by our own builders, then shown the way `GET /txs/{hash}/utxos` lists
// them, Blockfrost's collateral and reference flags included.
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  type IEvaluator,
  TxBuilder,
  type UTxO,
} from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { describe, expect, it } from "vitest";
import { payrollAddress, payrollScript, toBech32 } from "../src/contracts.js";
import { serialiseHex } from "../src/plutus/data.js";
import { type IndexedTxUtxos, decodePayrollSpend, PayrollDecodeError } from "../src/payroll/decode.js";
import { buildTrie, EMPTY_ROOT, payrollDatum, payoutTag, planBatch } from "../src/payroll/payroll.js";
import { payrollClaim, payrollReclaim } from "../src/tx/builders.js";
import { ALICE, BENEFICIARIES, TERMS } from "../src/vectors.js";

const TAGS: readonly ("SPEND" | "MINT" | "CERT" | "REWARD" | "VOTE" | "PROPOSE")[] = ["SPEND", "MINT", "CERT", "REWARD", "VOTE", "PROPOSE"];
const fixedBudget: IEvaluator = {
  async evaluateTx(tx: string) {
    return (deserializeTx(tx).witnessSet().redeemers()?.values() ?? []).map((r) => ({
      tag: TAGS[r.tag()]!,
      index: Number(r.index()),
      budget: { mem: 1_000_000, steps: 500_000_000 },
    }));
  },
};
const builder = new TxBuilder({
  network: "preprod",
  params: DEFAULT_PROTOCOL_PARAMETERS,
  costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
  evaluator: fixedBudget,
});

const ALICE_BECH32 = toBech32({ payment: { type: "key", hash: ALICE }, stake: null }, 0);
const payerUtxos: UTxO[] = [
  { input: { txHash: "aa".repeat(32), outputIndex: 0 }, output: { address: ALICE_BECH32, amount: [{ unit: "lovelace", quantity: "100000000" }] } },
];
const payer = { changeAddress: ALICE_BECH32, utxos: payerUtxos, collateral: payerUtxos };

const PAYROLL = payrollScript();
const ADDRESS = toBech32(payrollAddress(PAYROLL.hash, { type: "key", hash: "5a".repeat(28) }), 0);
const LOCKED = 7_252_000_000n;
const payrollRef = { txHash: "33".repeat(32), index: 1 };
const payrollUtxo: UTxO = {
  input: { txHash: payrollRef.txHash, outputIndex: payrollRef.index },
  output: { address: ADDRESS, amount: [{ unit: "lovelace", quantity: LOCKED.toString() }], plutusData: serialiseHex(payrollDatum("00".repeat(32), TERMS)) },
};

/** A built transaction as the indexer lists it: its inputs (by ref) and its outputs. */
function indexed(cbor: string): IndexedTxUtxos {
  const tx = deserializeTx(cbor);
  const body = tx.body();
  return {
    hash: body.hash().toString(),
    inputs: body
      .toCore()
      .inputs.map((i) => ({ tx_hash: i.txId, output_index: i.index, address: "", amount: [] })),
    outputs: body.outputs().map((o, i) => ({
      output_index: i,
      address: o.address().toBech32(),
      amount: [{ unit: "lovelace", quantity: o.amount().coin().toString() }],
      inline_datum: o.datum()?.asInlineData()?.toCbor() ?? null,
    })),
  };
}

async function claimOf(beneficiaries = BENEFICIARIES, claimed = [BENEFICIARIES[0]!]) {
  const trie = await buildTrie(beneficiaries);
  const planned = await planBatch(trie, claimed);
  const paid = claimed.reduce((n, p) => n + p.amount, 0n);
  const b = await builder.build(
    payrollClaim({
      script: PAYROLL,
      payroll: payrollUtxo,
      payrollRef,
      terms: TERMS,
      planned,
      rootAfter: planned.at(-1)!.rootAfter,
      rest: { "": { "": LOCKED - paid } },
      validFromSlot: 1000,
      validUntilSlot: 1200,
      networkId: 0,
    }),
    { payer },
  );
  return { tx: indexed(b.tx), rootAfter: planned.at(-1)!.rootAfter };
}

const opts = { terms: TERMS, payrollAddress: ADDRESS, remaining: BENEFICIARIES };

describe("decodePayrollSpend", () => {
  it("reads a claim: the leaf paid, the continuing UTxO and its root", async () => {
    const { tx, rootAfter } = await claimOf();
    expect(decodePayrollSpend(tx, payrollRef, opts)).toEqual({
      kind: "claimed",
      claimed: [BENEFICIARIES[0]],
      next: { txHash: tx.hash, index: 1 },
      rootAfter,
    });
  });

  it("reads the last claim, which leaves no payroll output", async () => {
    const last = [BENEFICIARIES[0]!];
    const { tx } = await claimOf(last, last);
    expect(decodePayrollSpend(tx, payrollRef, { ...opts, remaining: last })).toEqual({
      kind: "claimed",
      claimed: last,
      next: null,
      rootAfter: EMPTY_ROOT,
    });
  });

  it("reads a reclaim: nothing tagged, nothing left at the payroll address", async () => {
    const b = await builder.build(
      [...payrollReclaim({ script: PAYROLL, payroll: payrollUtxo, ownerKeyHash: ALICE })],
      { payer },
    );
    expect(decodePayrollSpend(indexed(b.tx), payrollRef, opts)).toEqual({ kind: "reclaimed" });
  });

  it("ignores collateral and reference entries, and tagged outputs to no leaf", async () => {
    const { tx, rootAfter } = await claimOf();
    const stranger = toBech32({ payment: { type: "key", hash: "ee".repeat(28) }, stake: null }, 0);
    const noisy: IndexedTxUtxos = {
      ...tx,
      inputs: [...tx.inputs, { tx_hash: "44".repeat(32), output_index: 0, address: "", amount: [], reference: true }],
      outputs: [
        ...tx.outputs,
        { output_index: 9, address: stranger, amount: [{ unit: "lovelace", quantity: "2000000" }], inline_datum: serialiseHex(payoutTag(payrollRef)) },
        { output_index: 10, address: ADDRESS, amount: [], collateral: true },
      ],
    };
    expect(decodePayrollSpend(noisy, payrollRef, opts)).toMatchObject({ kind: "claimed", rootAfter, claimed: [BENEFICIARIES[0]] });
    // Spending the payroll UTxO only as collateral is not spending it.
    const asCollateral: IndexedTxUtxos = {
      ...tx,
      inputs: tx.inputs.map((i) => (i.tx_hash === payrollRef.txHash ? { ...i, collateral: true } : i)),
    };
    expect(() => decodePayrollSpend(asCollateral, payrollRef, opts)).toThrow(PayrollDecodeError);
  });

  it("refuses a payout below its leaf and a payroll output with another datum", async () => {
    const { tx } = await claimOf();
    const short: IndexedTxUtxos = {
      ...tx,
      outputs: tx.outputs.map((o) =>
        o.output_index === 0 ? { ...o, amount: [{ unit: "lovelace", quantity: "1" }] } : o,
      ),
    };
    expect(() => decodePayrollSpend(short, payrollRef, opts)).toThrow(/less than its leaf/);
    const forged: IndexedTxUtxos = {
      ...tx,
      outputs: tx.outputs.map((o) =>
        o.address === ADDRESS ? { ...o, inline_datum: serialiseHex(payrollDatum("ab".repeat(32), { ...TERMS, claimAfter: 1n })) } : o,
      ),
    };
    expect(() => decodePayrollSpend(forged, payrollRef, opts)).toThrow(/another datum/);
  });
});
