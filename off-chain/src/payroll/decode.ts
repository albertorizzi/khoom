// What a transaction Khoom did not build did to a payroll UTxO (docs/PAYROLL-PLAN.md §4.6).
//
// The backend follows every live payroll UTxO; when one is spent by a transaction it did not
// submit (a claim made with another tool), it reads that transaction from the chain indexer and
// turns it into a payroll event. It reads the transaction's outputs, not its CBOR or redeemer:
// Yaci Store does not serve transaction CBOR by default, and every claim payout is tagged with
// the payroll UTxO it came from, which is enough. `PayrollStore.append` then checks the event
// against the trie and the root, so a wrong decoding is refused there, never recorded.

import { fromBech32 } from "../contracts.js";
import { bytesToHex, deserialiseHex, type PData, serialiseHex } from "../plutus/data.js";
import type { OutRef } from "../plutus/ledger.js";
import { EMPTY_ROOT, leafKey, type Payout, type PayrollTerms, payoutTag, payrollDatum } from "./payroll.js";

/** An input or output as the indexer's `GET /txs/{hash}/utxos` lists it (Blockfrost and Yaci Store). */
export type IndexedUtxo = {
  tx_hash?: string;
  output_index: number;
  address: string;
  amount: { unit: string; quantity: string }[];
  inline_datum?: string | null;
  /** Blockfrost flags collateral inputs and the collateral return; Yaci Store lists neither. */
  collateral?: boolean;
  /** Blockfrost lists reference inputs with this flag; Yaci Store leaves them out. */
  reference?: boolean;
};

/** The indexer's answer for one transaction's inputs and outputs. */
export type IndexedTxUtxos = { hash: string; inputs: IndexedUtxo[]; outputs: IndexedUtxo[] };

export type DecodedPayrollSpend =
  | { kind: "claimed"; claimed: Payout[]; next: OutRef | null; rootAfter: string }
  | { kind: "reclaimed" };

/** A transaction that cannot be read as a claim or a reclaim of the payroll UTxO. */
export class PayrollDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollDecodeError";
  }
}

/** Whether the transaction spends `ref` as an ordinary input (not as collateral or a reference). */
export function spendsRef(tx: IndexedTxUtxos, ref: OutRef): boolean {
  return tx.inputs.some(
    (i) => !i.collateral && !i.reference && i.tx_hash === ref.txHash && i.output_index === ref.index,
  );
}

/** A datum re-encoded canonically, so another tool's CBOR of the same data compares equal. */
function canonical(cbor: string | null | undefined): string | null {
  if (!cbor) return null;
  try {
    return serialiseHex(deserialiseHex(cbor));
  } catch {
    return null;
  }
}

function rootOf(datum: PData): string | null {
  if (typeof datum !== "object" || datum instanceof Uint8Array || !("constr" in datum)) return null;
  const root = datum.fields[0];
  return root instanceof Uint8Array ? bytesToHex(root) : null;
}

/**
 * Reads the spend of the payroll UTxO `payrollRef` by `tx`:
 * - outputs whose inline datum is the payroll's tag are payouts: a `claimed` event, with the
 *   continuing payroll output (at `payrollAddress`, datum `payrollDatum(root, terms)`) or none
 *   when the claim emptied the trie;
 * - no payout and no continuing output: a `reclaimed` event.
 *
 * With `remaining` (the leaves still in the trie), a payout counts as its leaf's amount when it
 * holds at least that much, which is what the validator requires; a tagged output to an address
 * with no leaf is not a payout of this payroll. Throws `PayrollDecodeError` otherwise.
 */
export function decodePayrollSpend(
  tx: IndexedTxUtxos,
  payrollRef: OutRef,
  opts: { terms: PayrollTerms; payrollAddress: string; remaining?: readonly Payout[] },
): DecodedPayrollSpend {
  if (!spendsRef(tx, payrollRef)) {
    throw new PayrollDecodeError(`transaction ${tx.hash} does not spend ${payrollRef.txHash}#${payrollRef.index}`);
  }
  const unit = opts.terms.policyId === "" ? "lovelace" : opts.terms.policyId + opts.terms.assetName;
  const tag = serialiseHex(payoutTag(payrollRef));
  const leaves = new Map((opts.remaining ?? []).map((p) => [leafKey(p.beneficiary).toString("hex"), p]));
  const outputs = tx.outputs.filter((o) => !o.collateral);

  const claimed: Payout[] = [];
  for (const o of outputs) {
    if (canonical(o.inline_datum) !== tag) continue;
    let beneficiary: Payout["beneficiary"];
    try {
      beneficiary = fromBech32(o.address);
    } catch {
      continue;
    }
    const paid = BigInt(o.amount.find((a) => a.unit === unit)?.quantity ?? "0");
    if (!opts.remaining) {
      claimed.push({ beneficiary, amount: paid });
      continue;
    }
    const leaf = leaves.get(leafKey(beneficiary).toString("hex"));
    if (!leaf) continue;
    if (paid < leaf.amount) {
      throw new PayrollDecodeError(`the payout to ${o.address} holds less than its leaf`);
    }
    claimed.push(leaf);
  }

  const atPayroll = outputs.filter((o) => o.address === opts.payrollAddress);
  if (atPayroll.length > 1) {
    throw new PayrollDecodeError(`transaction ${tx.hash} leaves ${atPayroll.length} outputs at the payroll address`);
  }
  const continuing = atPayroll[0];
  if (claimed.length === 0) {
    if (continuing) throw new PayrollDecodeError(`transaction ${tx.hash} moves the payroll without paying anyone`);
    return { kind: "reclaimed" };
  }
  if (!continuing) return { kind: "claimed", claimed, next: null, rootAfter: EMPTY_ROOT };

  const datum = canonical(continuing.inline_datum);
  const root = datum ? rootOf(deserialiseHex(datum)) : null;
  if (!root || datum !== serialiseHex(payrollDatum(root, opts.terms))) {
    throw new PayrollDecodeError(`the continuing payroll output of ${tx.hash} carries another datum`);
  }
  return {
    kind: "claimed",
    claimed,
    next: { txHash: tx.hash, index: continuing.output_index },
    rootAfter: root,
  };
}
