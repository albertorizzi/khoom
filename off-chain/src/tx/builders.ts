// Transaction builders (MeshTxBuilder). Each function adds the parts that
// the validators require to a builder that the caller owns: the caller sets
// the fetcher/evaluator, fee inputs, collateral and change, then completes,
// collects signatures and submits.
//
// They do not fetch anything: the caller passes the UTxOs it read from its
// indexer (see backend/BACKEND_CONNECTION.md).

import type { Asset, MeshTxBuilder, UTxO } from "@meshsdk/core";
import { blake2b } from "@noble/hashes/blake2b";
import { bytesToHex, serialise, serialiseHex, type PData } from "../plutus/data.js";
import { type Assets, type OutRef, type TxOutput } from "../plutus/ledger.js";
import { fromBech32, toBech32, type PayrollScript, type SmartAccountScript } from "../contracts.js";
import {
  SETTINGS_TOKEN_NAME,
  accountSettingsData,
  createAccountRedeemer,
  executeRedeemer,
  normaliseWitnesses,
  outputsHash,
  registerStakeRedeemer,
  spendRedeemer,
  validateSettings,
  type AccountSettings,
  type Signer,
  type Witness,
} from "../smart-account/intent.js";
import {
  claimRedeemer,
  payoutTag,
  payrollDatum,
  reclaimRedeemer,
  type PlannedClaim,
  type PayrollTerms,
} from "../payroll/payroll.js";
import type { Address } from "../plutus/ledger.js";

export function toMeshAssets(a: Assets): Asset[] {
  const out: Asset[] = [];
  for (const [policy, names] of Object.entries(a)) {
    for (const [name, qty] of Object.entries(names)) {
      if (qty === 0n) continue;
      out.push({ unit: policy === "" ? "lovelace" : policy + name, quantity: qty.toString() });
    }
  }
  return out;
}

function addOutput(tx: MeshTxBuilder, o: TxOutput, networkId: 0 | 1) {
  tx.txOut(toBech32(o.address, networkId), toMeshAssets(o.assets));
  if (o.datum.type === "inline") tx.txOutInlineDatumValue(serialiseHex(o.datum.data), "CBOR");
  if (o.datum.type === "hash") {
    if (!o.datum.data) throw new Error("datum hash output: pass the datum itself in `data`");
    const cbor = serialiseHex(o.datum.data);
    if (datumHash(o.datum.data) !== o.datum.hash.toLowerCase()) {
      throw new Error("datum hash output: `hash` is not blake2b_256(cbor(data))");
    }
    // Hash in the output, datum in the witness set (where DeFi batchers and
    // scripts read it).
    tx.txOutDatumEmbedValue(cbor, "CBOR");
  }
  // Output.reference_script on chain is only the script hash; building an
  // output with a reference script needs the script bytes, which TxOutput
  // does not carry.
  if (o.referenceScript) throw new Error("reference scripts are not supported by these builders");
}

/** blake2b_256(cbor(datum)): the hash a DatumHash output carries. */
export function datumHash(data: PData): string {
  return bytesToHex(blake2b(serialise(data), { dkLen: 32 }));
}

// ------------------------------------------------------------- treasury

/** Spends treasury UTxOs. Each member that signs must also be added with requiredSignerHash. */
export function treasurySpend(
  tx: MeshTxBuilder,
  args: { utxos: UTxO[]; scriptCbor: string; signers: string[] },
): MeshTxBuilder {
  for (const u of args.utxos) {
    tx.txIn(u.input.txHash, u.input.outputIndex, u.output.amount, u.output.address).txInScript(args.scriptCbor);
  }
  for (const k of args.signers) tx.requiredSignerHash(k);
  return tx;
}

// -------------------------------------------------------- smart account

/**
 * Creates an account: spends the seed, mints the settings NFT (once: the
 * seed can be spent only once) and locks it at the account address with
 * the settings as inline datum. `creator` (a Cardano member of the new
 * settings) signs. Call before adding other outputs, or pass `outputIndex`.
 * Funds are not needed here: send them to the account address at any time.
 *
 * `registerStake`: also register the stake credential Script(hash) in the
 * same transaction (every spend withdraws 0 from it), so creating an
 * account takes one transaction and one signature. The creator pays the
 * stake deposit (`keyDeposit`, refundable).
 */
export function smartAccountCreate(
  tx: MeshTxBuilder,
  a: {
    script: SmartAccountScript;
    seed: UTxO;
    settings: AccountSettings;
    address: Address;
    creator: string;
    /** Lovelace locked with the NFT (min-ADA), default 2 ADA. */
    lovelace?: bigint;
    outputIndex?: number;
    /** Register the account's stake credential in this transaction too. */
    registerStake?: boolean;
    networkId: 0 | 1;
  },
): MeshTxBuilder {
  const errors = validateSettings(a.settings);
  if (errors.length) throw new Error(`invalid settings: ${errors.join("; ")}`);
  if (a.address.payment.type !== "script" || a.address.payment.hash !== a.script.hash) {
    throw new Error("the settings NFT must go to the account address");
  }
  const creatorIsMember = a.settings.signers.some(
    (s) => s.type === "cardano" && s.keyHash.toLowerCase() === a.creator.toLowerCase(),
  );
  if (!creatorIsMember) throw new Error("the creator must be a Cardano member of the new settings");
  tx.txIn(a.seed.input.txHash, a.seed.input.outputIndex, a.seed.output.amount, a.seed.output.address);
  tx.mintPlutusScriptV3()
    .mint("1", a.script.hash, SETTINGS_TOKEN_NAME)
    .mintingScript(a.script.code)
    .mintRedeemerValue(serialiseHex(createAccountRedeemer(a.outputIndex ?? 0)), "CBOR");
  addOutput(tx, settingsOutput(a.script, a.address, a.settings, a.lovelace ?? 2_000_000n), a.networkId);
  if (a.registerStake) registerScriptStake(tx, { script: a.script, redeemer: registerStakeRedeemer });
  tx.requiredSignerHash(a.creator);
  return tx;
}

/**
 * Registers the stake credential Script(hash) of a script: an account
 * (`registerStakeRedeemer`; at creation prefer `smartAccountCreate` with
 * `registerStake`) or a spend rule (its `publish` ignores the redeemer:
 * any Data). Conway registration certificates carry the deposit, so the
 * script witnesses them; nobody signs. Fails on chain if the credential is
 * already registered.
 */
export function registerScriptStake(
  tx: MeshTxBuilder,
  a: { script: { code: string; rewardAddress: string }; redeemer: PData },
): MeshTxBuilder {
  return tx
    .registerStakeCertificate(a.script.rewardAddress)
    .certificateScript(a.script.code, "V3")
    .certificateRedeemerValue(serialiseHex(a.redeemer), "CBOR");
}

/** The output holding the settings NFT. */
export function settingsOutput(
  script: SmartAccountScript,
  address: Address,
  settings: AccountSettings,
  lovelace: bigint,
): TxOutput {
  return {
    address,
    assets: { "": { "": lovelace }, [script.hash]: { [SETTINGS_TOKEN_NAME]: 1n } },
    datum: { type: "inline", data: accountSettingsData(settings) },
    referenceScript: null,
  };
}

/** Whether a UTxO holds the settings NFT of `script`. */
export function holdsSettings(u: UTxO, script: SmartAccountScript): boolean {
  return u.output.amount.some((x) => x.unit === script.hash + SETTINGS_TOKEN_NAME && x.quantity === "1");
}

export type ExecuteArgs = {
  script: SmartAccountScript;
  /** The UTxO with the settings NFT: read as a reference input. */
  settingsUtxo: UTxO;
  /** The current settings (in `settingsUtxo`): signers and spend rules. */
  signers: Signer[];
  /**
   * Scripts of the account's spend rules, all of them, each with its
   * reward address registered. Not needed for a settings change.
   */
  rules?: SmartAccountScript[];
  /** Account UTxOs to spend: exactly the ones the signers approved. */
  utxos: UTxO[];
  /**
   * The approved outputs, signed in full: address, value, datum (none,
   * hash or inline) and reference script. Any DeFi order (swap, deposit,
   * loan) is an approved output with the protocol's datum, so the members
   * approve exactly what the protocol will read.
   *
   * Approve every output that the account's value goes to: value of the
   * spent account UTxOs not covered by approved outputs can be sent
   * anywhere by whoever builds the transaction.
   */
  outputs: TxOutput[];
  /**
   * Index of the first approved output (default 0). For protocols that want
   * their own outputs first: add those outputs before calling this.
   */
  outputsStart?: number;
  witnesses: Witness[];
  /** Cardano members who will sign the body (at least one). */
  cardanoSigners: string[];
  networkId: 0 | 1;
};

/**
 * Adds an `Execute` withdraw-zero + one `Spend` per account UTxO + the
 * approved outputs. Call it before adding any other output (or after
 * exactly `outputsStart` outputs), so the approved outputs land at
 * `outputsStart ..`. Other parts of a DeFi transaction (protocol script
 * inputs, reference inputs, mints, withdrawals) are added by the caller on
 * the same builder.
 *
 * Account UTxOs need no datum (CIP-69: datums are optional for Plutus V3
 * spends). MeshTxBuilder still wants a datum source for every script
 * input: `txInInlineDatumPresent()` satisfies it and adds no datum witness,
 * so it works for UTxOs with or without a datum.
 */
export function smartAccountExecute(tx: MeshTxBuilder, a: ExecuteArgs): MeshTxBuilder {
  if (a.cardanoSigners.length === 0) throw new Error("at least one Cardano member must sign");
  const refs: OutRef[] = a.utxos.map((u) => ({ txHash: u.input.txHash, index: u.input.outputIndex }));
  const hash = outputsHash(a.outputs);
  const witnesses = normaliseWitnesses(a.signers, a.witnesses);
  const redeemer = executeRedeemer(witnesses, refs, hash, a.outputsStart ?? 0, a.outputs.length);

  const changesSettings = a.utxos.some((u) => sameRef(u, a.settingsUtxo));
  if (changesSettings && a.utxos.length !== 1) {
    throw new Error("a settings change spends the settings UTxO alone");
  }

  for (const u of a.utxos) {
    tx.spendingPlutusScriptV3()
      .txIn(u.input.txHash, u.input.outputIndex, u.output.amount, u.output.address)
      .txInInlineDatumPresent()
      .txInScript(a.script.code)
      .txInRedeemerValue(serialiseHex(spendRedeemer), "CBOR");
  }
  if (!changesSettings) {
    tx.readOnlyTxInReference(a.settingsUtxo.input.txHash, a.settingsUtxo.input.outputIndex);
  }
  tx.withdrawalPlutusScriptV3()
    .withdrawal(a.script.rewardAddress, "0")
    .withdrawalScript(a.script.code)
    .withdrawalRedeemerValue(serialiseHex(redeemer), "CBOR");
  for (const rule of changesSettings ? [] : (a.rules ?? [])) {
    tx.withdrawalPlutusScriptV3()
      .withdrawal(rule.rewardAddress, "0")
      .withdrawalScript(rule.code)
      .withdrawalRedeemerValue(serialiseHex(0n), "CBOR");
  }
  for (const o of a.outputs) addOutput(tx, o, a.networkId);
  for (const k of a.cardanoSigners) tx.requiredSignerHash(k);
  return tx;
}

const sameRef = (a: UTxO, b: UTxO) =>
  a.input.txHash === b.input.txHash && a.input.outputIndex === b.input.outputIndex;

/**
 * Changes the settings: spends the settings UTxO alone, approved by the
 * current settings, and sends the NFT back to the same address with the
 * new settings and at least the same value. Spend rules are not run (the
 * threshold is the control on settings).
 */
export function smartAccountUpdateSettings(
  tx: MeshTxBuilder,
  a: Omit<ExecuteArgs, "utxos" | "outputs" | "rules" | "outputsStart"> & { settings: AccountSettings },
): MeshTxBuilder {
  const errors = validateSettings(a.settings);
  if (errors.length) throw new Error(`invalid settings: ${errors.join("; ")}`);
  const current = a.settingsUtxo;
  const lovelace = BigInt(current.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0");
  const others = current.output.amount.filter(
    (x) => x.unit !== "lovelace" && x.unit !== a.script.hash + SETTINGS_TOKEN_NAME,
  );
  if (others.length) throw new Error("the settings UTxO holds other tokens: move them first");
  const output = settingsOutput(a.script, fromBech32(current.output.address), a.settings, lovelace);
  return smartAccountExecute(tx, { ...a, utxos: [current], outputs: [output] });
}

// --------------------------------------------------------------- payroll

/** Locks one payroll period at `address` (payroll script + creator stake). */
export function payrollCreate(
  tx: MeshTxBuilder,
  a: { address: Address; root: string; terms: PayrollTerms; value: Assets; networkId: 0 | 1 },
): MeshTxBuilder {
  addOutput(
    tx,
    {
      address: a.address,
      assets: a.value,
      datum: { type: "inline", data: payrollDatum(a.root, a.terms) },
      referenceScript: null,
    },
    a.networkId,
  );
  return tx;
}

export type ClaimArgs = {
  script: PayrollScript;
  payroll: UTxO;
  payrollRef: OutRef;
  terms: PayrollTerms;
  planned: PlannedClaim[];
  /** Root after the last claim; "00…00" when the trie is empty. */
  rootAfter: string;
  /**
   * Value left after the claims (input value minus the paid amounts). Only
   * used while the trie is not empty: the last claim closes the UTxO and
   * the leftover (the creator's min-ADA deposit) goes to the change
   * address, i.e. to whoever submits the claim.
   */
  rest: Assets;
  /** POSIX ms of the payroll `claim_after`, converted to a slot by the caller. */
  validFromSlot: number;
  networkId: 0 | 1;
};

/**
 * Claim batch: payout outputs at 0..n-1 (tagged with the payroll
 * OutputReference), then the continuing payroll UTxO at n, unless the batch
 * empties the trie. The submitter pays the fees (and the min-ADA of token
 * payouts). Call it on a fresh builder.
 */
export function payrollClaim(tx: MeshTxBuilder, a: ClaimArgs): MeshTxBuilder {
  const tag = payoutTag(a.payrollRef);
  const empty = /^0+$/.test(a.rootAfter);
  tx.spendingPlutusScriptV3()
    .txIn(a.payroll.input.txHash, a.payroll.input.outputIndex, a.payroll.output.amount, a.payroll.output.address)
    .txInInlineDatumPresent()
    .txInScript(a.script.code)
    .txInRedeemerValue(serialiseHex(claimRedeemer(a.planned)), "CBOR");
  const { policyId, assetName } = a.terms;
  for (const c of a.planned) {
    addOutput(
      tx,
      {
        address: c.payout.beneficiary,
        assets: { [policyId]: { [assetName]: c.payout.amount } },
        datum: { type: "inline", data: tag },
        referenceScript: null,
      },
      a.networkId,
    );
  }
  if (!empty) {
    addOutput(
      tx,
      {
        address: fromBech32(a.payroll.output.address), // same address, same stake credential
        assets: a.rest,
        datum: { type: "inline", data: payrollDatum(a.rootAfter, a.terms) },
        referenceScript: null,
      },
      a.networkId,
    );
  }
  tx.invalidBefore(a.validFromSlot);
  return tx;
}

/**
 * The owner takes a payroll UTxO back, at any time. Authorisation:
 * - owner = native-script multisig: also spend one treasury UTxO in the same
 *   transaction (`treasurySpend`), so its M-of-N signatures are required;
 * - owner = smart account: also run `smartAccountExecute` on one account UTxO;
 * - owner = key: pass `ownerKeyHash`, it must sign.
 */
export function payrollReclaim(
  tx: MeshTxBuilder,
  a: { script: PayrollScript; payroll: UTxO; ownerKeyHash?: string },
): MeshTxBuilder {
  tx.spendingPlutusScriptV3()
    .txIn(a.payroll.input.txHash, a.payroll.input.outputIndex, a.payroll.output.amount, a.payroll.output.address)
    .txInInlineDatumPresent()
    .txInScript(a.script.code)
    .txInRedeemerValue(serialiseHex(reclaimRedeemer), "CBOR");
  if (a.ownerKeyHash) tx.requiredSignerHash(a.ownerKeyHash);
  return tx;
}
