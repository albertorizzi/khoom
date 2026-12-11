// Transaction builders. Each function returns the Mesh `TxBuilder` parts
// that the validators require; the caller puts them in one build with any
// other parts and a payer (who pays the fee, the collateral and gets the
// change), then collects the signatures and submits:
//
//   const built = await new TxBuilder({ network, provider }).build(
//     smartAccountExecute({ ... }),
//     { payer: { changeAddress, utxos } },
//   );
//   built.tx; built.txHash;                 // unsigned CBOR, body hash
//   await built.addWitnesses(witnessSet);   // from signTx(built.tx, true)
//   await built.submit();
//
// They do not fetch anything: the caller passes the UTxOs it read from its
// indexer (see backend/BACKEND_CONNECTION.md), in full, so the build needs
// no lookup for them.

import {
  certificate,
  guard,
  minCoin,
  mint,
  output,
  referenceInput,
  spend,
  validity,
  withdrawal,
  type Asset,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";
import { blake2b } from "@noble/hashes/blake2b";
import { bytesToHex, serialise, serialiseHex, type PData } from "../plutus/data.js";
import { type Assets, type OutRef, type TxOutput } from "../plutus/ledger.js";
import {
  fromBech32,
  smartAccountAddress,
  toBech32,
  type PayrollScript,
  type SmartAccountScript,
} from "../contracts.js";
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

/** Plutus data as the parts take it: its CBOR, written byte for byte. */
const cbor = (data: PData) => ({ type: "CBOR" as const, content: serialiseHex(data) });

/** A Plutus V3 script attached to the transaction. */
const v3 = (code: string) => ({ code, version: "V3" as const });

/**
 * The output part of a `TxOutput`. A value without lovelace gets the
 * minimum the output needs (min-ADA), paid by the payer.
 */
export function outputPart(o: TxOutput, networkId: 0 | 1, label?: string): TxPart {
  // Output.reference_script on chain is only the script hash; building an
  // output with a reference script needs the script bytes, which TxOutput
  // does not carry.
  if (o.referenceScript) throw new Error("reference scripts are not supported by these builders");
  const address = toBech32(o.address, networkId);
  const value = toMeshAssets(o.assets);
  if (o.datum.type === "inline") {
    return output({ address, value, datum: { type: "inline", data: cbor(o.datum.data) }, label });
  }
  if (o.datum.type === "hash") {
    if (!o.datum.data) throw new Error("datum hash output: pass the datum itself in `data`");
    if (datumHash(o.datum.data) !== o.datum.hash.toLowerCase()) {
      throw new Error("datum hash output: `hash` is not blake2b_256(cbor(data))");
    }
    // Hash in the output, datum in the witness set (where DeFi batchers and
    // scripts read it).
    return output({ address, value, datum: { type: "hash", data: cbor(o.datum.data), embed: true }, label });
  }
  return output({ address, value, label });
}

/** blake2b_256(cbor(datum)): the hash a DatumHash output carries. */
export function datumHash(data: PData): string {
  return bytesToHex(blake2b(serialise(data), { dkLen: 32 }));
}

// ------------------------------------------------------------- treasury

/**
 * Spends treasury UTxOs (native script). `signers`: the members who will
 * sign, added as required signers so the fee counts their witnesses.
 */
export function treasurySpend(args: { utxos: UTxO[]; scriptCbor: string; signers: string[] }): TxPart[] {
  return [
    ...args.utxos.map((u) => spend.native({ utxo: u, script: args.scriptCbor, label: "treasury" })),
    ...args.signers.map((k) => guard.pubKey({ keyHash: k })),
  ];
}

// -------------------------------------------------------- smart account

/**
 * Creates an account: spends the seed, mints the settings NFT (once: the
 * seed can be spent only once) and locks it at the account address with
 * the settings as inline datum. `creator` (a Cardano member of the new
 * settings) signs. Its output must be the first output part of the build,
 * or pass its position in `outputIndex`.
 * Funds are not needed here: send them to the account address at any time.
 *
 * `registerStake`: also register the stake credential Script(hash) in the
 * same transaction (every spend withdraws 0 from it), so creating an
 * account takes one transaction and one signature. The creator pays the
 * stake deposit (`keyDeposit`, refundable).
 */
export function smartAccountCreate(a: {
  script: SmartAccountScript;
  seed: UTxO;
  settings: AccountSettings;
  address: Address;
  creator: string;
  /**
   * Lovelace locked with the NFT, default 2 ADA. The signers approve this
   * output's value at every settings change, so it is stated, never left
   * to the build: raise it for settings whose datum needs more min-ADA
   * (the build then fails with OUTPUT_BELOW_MIN_COIN).
   */
  lovelace?: bigint;
  outputIndex?: number;
  /** Register the account's stake credential in this transaction too. */
  registerStake?: boolean;
  networkId: 0 | 1;
}): TxPart[] {
  const errors = validateSettings(a.settings);
  if (errors.length) throw new Error(`invalid settings: ${errors.join("; ")}`);
  if (a.address.payment.type !== "script" || a.address.payment.hash !== a.script.hash) {
    throw new Error("the settings NFT must go to the account address");
  }
  const creatorIsMember = a.settings.signers.some(
    (s) => s.type === "cardano" && s.keyHash.toLowerCase() === a.creator.toLowerCase(),
  );
  if (!creatorIsMember) throw new Error("the creator must be a Cardano member of the new settings");
  return [
    spend.pubKey({ utxo: a.seed, label: "seed" }),
    mint.plutus({
      script: v3(a.script.code),
      redeemer: { data: cbor(createAccountRedeemer(a.outputIndex ?? 0)) },
      assets: { [SETTINGS_TOKEN_NAME]: 1n },
      label: "settings NFT",
    }),
    outputPart(settingsOutput(a.script, a.address, a.settings, a.lovelace ?? 2_000_000n), a.networkId, "settings"),
    ...(a.registerStake ? registerScriptStake({ script: a.script, redeemer: registerStakeRedeemer }) : []),
    guard.pubKey({ keyHash: a.creator }),
  ];
}

/**
 * Registers the stake credential Script(hash) of a script: an account
 * (`registerStakeRedeemer`; at creation prefer `smartAccountCreate` with
 * `registerStake`) or a spend rule (its `publish` ignores the redeemer:
 * any Data). The Conway registration certificate (7) states the deposit
 * (`keyDeposit`, read from the protocol parameters at build), so the script
 * witnesses it; nobody signs. Fails on chain if the credential is already
 * registered.
 */
export function registerScriptStake(a: {
  script: { code: string; rewardAddress: string };
  redeemer: PData;
}): TxPart[] {
  return [
    certificate.stakeRegistration({
      stake: a.script.rewardAddress,
      witness: { plutus: v3(a.script.code), redeemer: { data: cbor(a.redeemer) } },
      label: "stake registration",
    }),
  ];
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

/** The default lovelace of the settings output, and the least `settingsLovelace` gives. */
export const SETTINGS_LOVELACE_FLOOR = 2_000_000n;

/**
 * The lovelace to lock with the settings NFT of an account created with
 * `settings`: the min-ADA of the settings output as if it listed
 * `headroomSigners` more signers of the largest key (33 bytes), rounded up
 * to 0.1 ADA, and never under `SETTINGS_LOVELACE_FLOOR`. The headroom lets a
 * later settings change add signers without topping the output up. The
 * output's size does not depend on which seed the account comes from (every
 * script hash is 28 bytes), so the figure is known before the seed is.
 */
export function settingsLovelace(
  settings: AccountSettings,
  coinsPerUtxoSize: number,
  headroomSigners = 2,
): bigint {
  const padding: Signer[] = Array.from({ length: headroomSigners }, (_, i) => ({
    type: "bitcoin",
    publicKey: (i + 1).toString(16).padStart(66, "0"),
  }));
  const padded: AccountSettings = { ...settings, signers: [...settings.signers, ...padding] };
  const hash = "00".repeat(28);
  const script = { code: "", hash, rewardAddress: "" };
  const part = outputPart(
    settingsOutput(script, smartAccountAddress(hash, "self"), padded, 0n),
    0,
    "settings",
  );
  const min = minCoin(part as Parameters<typeof minCoin>[0], { coinsPerUtxoSize });
  const step = 100_000n;
  const rounded = ((min + step - 1n) / step) * step;
  return rounded > SETTINGS_LOVELACE_FLOOR ? rounded : SETTINGS_LOVELACE_FLOOR;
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
 * An `Execute` withdraw-zero + one `Spend` per account UTxO + the approved
 * outputs. Output parts keep their order in the build, so put these parts
 * before any other output part (or after exactly `outputsStart` of them):
 * the approved outputs land at `outputsStart ..`, the change after them.
 * Other parts of a DeFi transaction (protocol script inputs, reference
 * inputs, mints, withdrawals) are added by the caller to the same build.
 *
 * Account UTxOs need no datum (CIP-69: datums are optional for Plutus V3
 * spends): the spend part reads the datum from the UTxO, inline or none,
 * and adds no datum witness.
 */
export function smartAccountExecute(a: ExecuteArgs): TxPart[] {
  if (a.cardanoSigners.length === 0) throw new Error("at least one Cardano member must sign");
  const refs: OutRef[] = a.utxos.map((u) => ({ txHash: u.input.txHash, index: u.input.outputIndex }));
  const hash = outputsHash(a.outputs);
  const witnesses = normaliseWitnesses(a.signers, a.witnesses);
  const redeemer = executeRedeemer(witnesses, refs, hash, a.outputsStart ?? 0, a.outputs.length);

  const changesSettings = a.utxos.some((u) => sameRef(u, a.settingsUtxo));
  if (changesSettings && a.utxos.length !== 1) {
    throw new Error("a settings change spends the settings UTxO alone");
  }

  return [
    ...a.utxos.map((u) =>
      spend.plutus({ utxo: u, script: v3(a.script.code), redeemer: { data: cbor(spendRedeemer) }, label: "account" }),
    ),
    ...(changesSettings ? [] : [referenceInput({ utxo: a.settingsUtxo, label: "settings" })]),
    withdrawal.plutus({
      rewardAddress: a.script.rewardAddress,
      amount: 0n,
      script: v3(a.script.code),
      redeemer: { data: cbor(redeemer) },
      label: "execute",
    }),
    ...(changesSettings ? [] : (a.rules ?? [])).map((rule) =>
      withdrawal.plutus({
        rewardAddress: rule.rewardAddress,
        amount: 0n,
        script: v3(rule.code),
        redeemer: { data: cbor(0n) },
        label: `spend rule ${rule.hash}`,
      }),
    ),
    ...a.outputs.map((o, i) => outputPart(o, a.networkId, `approved output ${i}`)),
    ...a.cardanoSigners.map((k) => guard.pubKey({ keyHash: k })),
  ];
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
  a: Omit<ExecuteArgs, "utxos" | "outputs" | "rules" | "outputsStart"> & { settings: AccountSettings },
): TxPart[] {
  const errors = validateSettings(a.settings);
  if (errors.length) throw new Error(`invalid settings: ${errors.join("; ")}`);
  const current = a.settingsUtxo;
  const lovelace = BigInt(current.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0");
  const others = current.output.amount.filter(
    (x) => x.unit !== "lovelace" && x.unit !== a.script.hash + SETTINGS_TOKEN_NAME,
  );
  if (others.length) throw new Error("the settings UTxO holds other tokens: move them first");
  const next = settingsOutput(a.script, fromBech32(current.output.address), a.settings, lovelace);
  return smartAccountExecute({ ...a, utxos: [current], outputs: [next] });
}

// --------------------------------------------------------------- payroll

/** Locks one payroll period at `address` (payroll script + creator stake). */
export function payrollCreate(a: {
  address: Address;
  root: string;
  terms: PayrollTerms;
  value: Assets;
  networkId: 0 | 1;
}): TxPart[] {
  return [
    outputPart(
      {
        address: a.address,
        assets: a.value,
        datum: { type: "inline", data: payrollDatum(a.root, a.terms) },
        referenceScript: null,
      },
      a.networkId,
      "payroll",
    ),
  ];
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
  /** First slot the claim is no longer valid in: bounds how long a built claim holds the UTxO. */
  validUntilSlot?: number;
  networkId: 0 | 1;
};

/**
 * Claim batch: payout outputs at 0..n-1 (tagged with the payroll
 * OutputReference), then the continuing payroll UTxO at n, unless the batch
 * empties the trie. The submitter pays the fees (and the min-ADA of token
 * payouts). Its output parts must be the first ones of the build.
 */
export function payrollClaim(a: ClaimArgs): TxPart[] {
  const tag = payoutTag(a.payrollRef);
  const empty = /^0+$/.test(a.rootAfter);
  const { policyId, assetName } = a.terms;
  return [
    spend.plutus({
      utxo: a.payroll,
      script: v3(a.script.code),
      redeemer: { data: cbor(claimRedeemer(a.planned)) },
      label: "payroll",
    }),
    ...a.planned.map((c, i) =>
      outputPart(
        {
          address: c.payout.beneficiary,
          assets: { [policyId]: { [assetName]: c.payout.amount } },
          datum: { type: "inline", data: tag },
          referenceScript: null,
        },
        a.networkId,
        `payout ${i}`,
      ),
    ),
    ...(empty
      ? []
      : [
          outputPart(
            {
              address: fromBech32(a.payroll.output.address), // same address, same stake credential
              assets: a.rest,
              datum: { type: "inline", data: payrollDatum(a.rootAfter, a.terms) },
              referenceScript: null,
            },
            a.networkId,
            "payroll",
          ),
        ]),
    validity(
      a.validUntilSlot === undefined
        ? { invalidBefore: a.validFromSlot }
        : { invalidBefore: a.validFromSlot, invalidHereafter: a.validUntilSlot },
    ),
  ];
}

/**
 * The owner takes a payroll UTxO back, at any time. Authorisation:
 * - owner = native-script multisig: also spend one treasury UTxO in the same
 *   transaction (add the `treasurySpend` parts), so its M-of-N signatures
 *   are required;
 * - owner = smart account: also add `smartAccountExecute` on one account UTxO;
 * - owner = key: pass `ownerKeyHash`, it must sign.
 */
export function payrollReclaim(a: { script: PayrollScript; payroll: UTxO; ownerKeyHash?: string }): TxPart[] {
  return [
    spend.plutus({
      utxo: a.payroll,
      script: v3(a.script.code),
      redeemer: { data: cbor(reclaimRedeemer) },
      label: "payroll",
    }),
    ...(a.ownerKeyHash ? [guard.pubKey({ keyHash: a.ownerKeyHash })] : []),
  ];
}
