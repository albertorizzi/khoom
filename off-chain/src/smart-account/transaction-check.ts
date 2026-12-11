// The final transaction of a smart-account proposal, checked against what the signers approved
// before anyone is asked to sign it. The builder adds the payer's inputs, change, fee and
// collateral; nothing else may change: the approved inputs, the approved output slice (datums
// included), the reference to the settings, the Cardano keys that sign for the account and the
// validity bound. Decodes the CBOR itself, so it checks the bytes the wallets will sign.

import { deserializeTx } from "@meshsdk/core-cst";
import { toBech32 } from "../contracts.js";
import { serialiseHex } from "../plutus/data.js";
import type { Address, OutRef, TxOutput } from "../plutus/ledger.js";
import { payoutTag } from "../payroll/payroll.js";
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
  /**
   * Script inputs the proposal spends besides the account's (a reclaimed payroll UTxO): each
   * must be spent. They are not in the digest, which covers the account's inputs only.
   */
  extraScriptInputs?: readonly OutRef[];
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

const keyOf = (r: OutRef) => refKey({ txHash: r.txHash, outputIndex: r.index });

type BodyOutput = ReturnType<ReturnType<ReturnType<typeof deserializeTx>["body"]>["outputs"]>[number];

/** A body output's value by unit. */
function valueOfOutput(got: BodyOutput): Record<string, bigint> {
  const value = got.amount();
  const have: Record<string, bigint> = { lovelace: value.coin() };
  for (const [unit, q] of value.multiasset() ?? new Map()) have[unit] = (have[unit] ?? 0n) + q;
  return have;
}

/** Address, exact value, datum and no reference script: pushes what differs. */
function compareOutput(got: BodyOutput, want: TxOutput, where: string, networkId: 0 | 1, problems: string[]) {
  if (got.address().toBech32() !== toBech32(want.address, networkId)) {
    problems.push(`${where} goes to another address`);
  }
  const have = valueOfOutput(got);
  const need = fromLedgerAssets(want.assets);
  const units = new Set([...Object.keys(have), ...Object.keys(need)]);
  for (const unit of units) {
    if ((have[unit] ?? 0n) !== (need[unit] ?? 0n)) problems.push(`${where} holds another amount of ${unit}`);
  }
  compareDatum(got, want.datum, where, problems);
  if (got.scriptRef()) problems.push(`${where} carries a reference script`);
}

function compareDatum(got: BodyOutput, want: TxOutput["datum"], where: string, problems: string[]) {
  const datum = got.datum();
  if (want.type === "none") {
    if (datum) problems.push(`${where} carries a datum`);
  } else if (want.type === "inline") {
    if (datum?.asInlineData()?.toCbor() !== serialiseHex(want.data)) {
      problems.push(`${where} carries another inline datum`);
    }
  } else if (datum?.asDataHash()?.toLowerCase() !== want.hash.toLowerCase()) {
    problems.push(`${where} carries another datum hash`);
  }
}

/** Mints, certificates, governance and unexpected withdrawals: none allowed. */
function checkNoSideEffects(core: ReturnType<ReturnType<ReturnType<typeof deserializeTx>["body"]>["toCore"]>, problems: string[]) {
  if (core.mint && core.mint.size > 0) problems.push("the transaction mints or burns tokens");
  if (core.certificates && core.certificates.length > 0) problems.push("the transaction carries certificates");
  if (core.proposalProcedures?.length || core.votingProcedures?.length) {
    problems.push("the transaction carries governance actions");
  }
}

/** Checks `cbor` against `expected`; throws `FinalBodyError` listing every difference. */
export function checkFinalBody(cbor: string, expected: FinalBodyExpectation): FinalBody {
  const tx = deserializeTx(cbor);
  const body = tx.body();
  const core = body.toCore();
  const problems: string[] = [];

  const approved = new Set(expected.approvedRefs.map(keyOf));
  const extra = new Set((expected.extraScriptInputs ?? []).map(keyOf));
  const inputs = core.inputs.map((i) => refKey({ txHash: i.txId, outputIndex: i.index }));
  for (const ref of approved) if (!inputs.includes(ref)) problems.push(`approved input ${ref} is not spent`);
  for (const ref of extra) if (!inputs.includes(ref)) problems.push(`script input ${ref} is not spent`);
  const payerInputs: string[] = [];
  for (const ref of inputs) {
    if (approved.has(ref) || extra.has(ref)) continue;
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
    if (!got) problems.push(`approved output ${i} is missing`);
    else compareOutput(got, want, `approved output ${i}`, expected.networkId, problems);
  });

  const signers = (core.requiredExtraSignatures ?? []).map((k) => k.toLowerCase());
  for (const key of expected.accountKeys) {
    if (!signers.includes(key.toLowerCase())) problems.push(`account key ${key} is not a required signer`);
  }

  checkNoSideEffects(core, problems);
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

// ------------------------------------------------------------------- claims

export type ClaimBodyExpectation = {
  /** The live payroll UTxO: the only script input. */
  payrollRef: OutRef;
  /** Output 0: the beneficiary, at least `amount` of `unit`, tagged with `payrollRef`. */
  payout: { address: Address; unit: string; amount: bigint };
  /** Output 1: the continuing payroll UTxO (new root, the rest), null when the claim empties it. */
  continuing: TxOutput | null;
  /** The payroll address: no other output may go there. */
  payrollAddress: Address;
  validFromSlot: number;
  validUntilSlot: number;
  /** Out refs the claimant's wallet offered: the only other inputs allowed. */
  payerRefs: ReadonlySet<string>;
  networkId: 0 | 1;
};

export type ClaimBody = {
  txHash: string;
  fee: bigint;
  payerInputs: string[];
  invalidHereafter: number;
};

/**
 * Checks a built claim before the claimant signs it; throws `FinalBodyError` listing every
 * difference. The claimant's wallet adds fee inputs, change and collateral; the payroll side
 * must be exactly what the backend planned.
 */
export function checkClaimBody(cbor: string, expected: ClaimBodyExpectation): ClaimBody {
  const tx = deserializeTx(cbor);
  const body = tx.body();
  const core = body.toCore();
  const problems: string[] = [];
  const where = (i: number) => (i === 0 ? "the payout" : "the continuing payroll output");

  const live = keyOf(expected.payrollRef);
  const inputs = core.inputs.map((i) => refKey({ txHash: i.txId, outputIndex: i.index }));
  if (!inputs.includes(live)) problems.push(`the payroll UTxO ${live} is not spent`);
  const payerInputs: string[] = [];
  for (const ref of inputs) {
    if (ref === live) continue;
    if (expected.payerRefs.has(ref)) payerInputs.push(ref);
    else problems.push(`input ${ref} is neither the payroll's nor the claimant's`);
  }

  const outputs = body.outputs();
  const payout = outputs[0];
  if (!payout) problems.push("the payout is missing");
  else {
    if (payout.address().toBech32() !== toBech32(expected.payout.address, expected.networkId)) {
      problems.push(`${where(0)} goes to another address`);
    }
    if ((valueOfOutput(payout)[expected.payout.unit] ?? 0n) < expected.payout.amount) {
      problems.push(`${where(0)} pays less than the salary`);
    }
    compareDatum(payout, { type: "inline", data: payoutTag(expected.payrollRef) }, where(0), problems);
    if (payout.scriptRef()) problems.push(`${where(0)} carries a reference script`);
  }
  if (expected.continuing) {
    const next = outputs[1];
    if (!next) problems.push(`${where(1)} is missing`);
    else compareOutput(next, expected.continuing, where(1), expected.networkId, problems);
  }
  const payrollBech32 = toBech32(expected.payrollAddress, expected.networkId);
  outputs.forEach((o, i) => {
    if (i === 1 && expected.continuing) return;
    if (o.address().toBech32() === payrollBech32) problems.push(`output ${i} goes to the payroll address`);
  });

  checkNoSideEffects(core, problems);
  if (core.withdrawals?.length) problems.push("the transaction withdraws rewards");
  if (core.validityInterval?.invalidBefore !== expected.validFromSlot) {
    problems.push("the claim opens at another slot");
  }
  const invalidHereafter = core.validityInterval?.invalidHereafter;
  if (invalidHereafter !== expected.validUntilSlot) problems.push("the claim expires at another slot");

  if (problems.length > 0) throw new FinalBodyError(problems);
  return { txHash: body.hash().toString(), fee: core.fee, payerInputs, invalidHereafter: Number(invalidHereafter) };
}
