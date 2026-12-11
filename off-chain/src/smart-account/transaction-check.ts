// The final transaction of a smart-account proposal, checked against what the signers approved
// before anyone is asked to sign it. The builder adds the payer's inputs, change, fee and
// collateral; nothing else may change: the approved inputs, the approved output slice (datums
// included), the reference to the settings, the Cardano keys that sign for the account and the
// validity bound. Decodes the CBOR itself, so it checks the bytes the wallets will sign.

import { deserializeTx } from "@meshsdk/core-cst";
import { toBech32 } from "../contracts.js";
import { serialiseHex } from "../plutus/data.js";
import type { OutRef, TxOutput } from "../plutus/ledger.js";
import { fromLedgerAssets, refKey } from "./payment.js";

export type FinalBodyExpectation = {
  /** The account UTxOs the signers approved, and no other account input. */
  approvedRefs: readonly OutRef[];
  /** The settings UTxO, read as a reference input; absent for a settings change (it is spent). */
  settingsRef?: OutRef;
  /** The approved outputs, at `outputsStart`. */
  outputs: readonly TxOutput[];
  outputsStart?: number;
  networkId: 0 | 1;
  /** Cardano keys of the account that sign the body: each must be a required signer. */
  accountKeys: readonly string[];
  /** Out refs the payer's wallet offered: the only other inputs allowed. */
  payerRefs: ReadonlySet<string>;
  /** Reward addresses withdrawn from (zero): the account's, and its spend rules'. */
  withdrawals: readonly string[];
};

/** A built transaction that does not do what was approved. */
export class FinalBodyError extends Error {
  constructor(readonly problems: string[]) {
    super(`the built transaction differs from the approved one: ${problems.join("; ")}`);
    this.name = "FinalBodyError";
  }
}

/** What the check reads from the body, for the caller to store. */
export type FinalBody = {
  txHash: string;
  fee: bigint;
  /** Inputs from the payer's wallet, `txHash#index`. */
  payerInputs: string[];
  /** Slot from which the transaction is no longer valid. */
  invalidHereafter: number;
  requiredSigners: string[];
};

/** Checks `cbor` against `expected`; throws `FinalBodyError` listing every difference. */
export function checkFinalBody(cbor: string, expected: FinalBodyExpectation): FinalBody {
  const tx = deserializeTx(cbor);
  const body = tx.body();
  const core = body.toCore();
  const problems: string[] = [];

  const approved = new Set(expected.approvedRefs.map((r) => refKey({ txHash: r.txHash, outputIndex: r.index })));
  const inputs = core.inputs.map((i) => refKey({ txHash: i.txId, outputIndex: i.index }));
  for (const ref of approved) if (!inputs.includes(ref)) problems.push(`approved input ${ref} is not spent`);
  const payerInputs: string[] = [];
  for (const ref of inputs) {
    if (approved.has(ref)) continue;
    if (expected.payerRefs.has(ref)) payerInputs.push(ref);
    else problems.push(`input ${ref} is neither approved nor the payer's`);
  }

  const refs = (core.referenceInputs ?? []).map((i) => refKey({ txHash: i.txId, outputIndex: i.index }));
  if (expected.settingsRef) {
    const settings = refKey({ txHash: expected.settingsRef.txHash, outputIndex: expected.settingsRef.index });
    if (!refs.includes(settings)) problems.push("the settings UTxO is not read");
  }

  const start = expected.outputsStart ?? 0;
  const outputs = body.outputs();
  expected.outputs.forEach((want, i) => {
    const got = outputs[start + i];
    if (!got) {
      problems.push(`approved output ${i} is missing`);
      return;
    }
    const where = `approved output ${i}`;
    if (got.address().toBech32() !== toBech32(want.address, expected.networkId)) {
      problems.push(`${where} goes to another address`);
    }
    const value = got.amount();
    const have: Record<string, bigint> = { lovelace: value.coin() };
    for (const [unit, q] of value.multiasset() ?? new Map()) have[unit] = (have[unit] ?? 0n) + q;
    const need = fromLedgerAssets(want.assets);
    const units = new Set([...Object.keys(have), ...Object.keys(need)]);
    for (const unit of units) {
      if ((have[unit] ?? 0n) !== (need[unit] ?? 0n)) problems.push(`${where} holds another amount of ${unit}`);
    }
    const datum = got.datum();
    if (want.datum.type === "none") {
      if (datum) problems.push(`${where} carries a datum`);
    } else if (want.datum.type === "inline") {
      if (datum?.asInlineData()?.toCbor() !== serialiseHex(want.datum.data)) {
        problems.push(`${where} carries another inline datum`);
      }
    } else if (datum?.asDataHash()?.toLowerCase() !== want.datum.hash.toLowerCase()) {
      problems.push(`${where} carries another datum hash`);
    }
    if (got.scriptRef()) problems.push(`${where} carries a reference script`);
  });

  const signers = (core.requiredExtraSignatures ?? []).map((k) => k.toLowerCase());
  for (const key of expected.accountKeys) {
    if (!signers.includes(key.toLowerCase())) problems.push(`account key ${key} is not a required signer`);
  }

  if (core.mint && core.mint.size > 0) problems.push("the transaction mints or burns tokens");
  if (core.certificates && core.certificates.length > 0) problems.push("the transaction carries certificates");
  if (core.proposalProcedures?.length || core.votingProcedures?.length) {
    problems.push("the transaction carries governance actions");
  }
  const allowed = new Set(expected.withdrawals);
  for (const w of core.withdrawals ?? []) {
    if (!allowed.has(w.stakeAddress)) problems.push(`withdrawal from ${w.stakeAddress} was not expected`);
    else if (w.quantity !== 0n) problems.push(`withdrawal from ${w.stakeAddress} is not zero`);
  }
  for (const w of expected.withdrawals) {
    if (!(core.withdrawals ?? []).some((x) => x.stakeAddress === w)) problems.push(`no withdraw-zero from ${w}`);
  }

  const invalidHereafter = core.validityInterval?.invalidHereafter;
  if (invalidHereafter === undefined) problems.push("the transaction has no validity limit");

  if (problems.length > 0) throw new FinalBodyError(problems);
  return {
    txHash: body.hash().toString(),
    fee: core.fee,
    payerInputs,
    invalidHereafter: Number(invalidHereafter),
    requiredSigners: signers,
  };
}
