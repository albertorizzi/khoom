// Preparing a payment from a smart account: which account UTxOs it spends, the outputs the
// signers approve (the recipient's, then the account's change), and the digest they sign.
//
// The account's value never leaves through the payer's change: every UTxO selected here is
// spent in full into approved outputs, tokens included. The settings NFT is never selected.
// The payer (the proposer's wallet) only adds the fee and the collateral when the final
// transaction is built (`smartAccountExecute`), after the approved outputs.
//
// Pure: no I/O. The caller passes the account's UTxOs as it read them, the out refs other
// proposals hold, and the chain's `coinsPerUtxoSize`.

import { deserializeAddress, minCoin, type UTxO } from "@meshsdk/core";
import { fromBech32, toBech32 } from "../contracts.js";
import { bytesToHex, deserialiseHex, serialiseHex } from "../plutus/data.js";
import type { Address, Assets, OutRef, TxOutput } from "../plutus/ledger.js";
import { outputPart, toMeshAssets } from "../tx/builders.js";
import { SETTINGS_TOKEN_NAME, spendDigest } from "./intent.js";

/** Quantities by Mesh unit: `lovelace`, or policy id + asset name, hex. */
export type UnitAmounts = Record<string, bigint>;

export type PaymentErrorCode =
  | "INVALID_RECIPIENT"
  | "WRONG_NETWORK"
  | "AMOUNT_TOO_SMALL"
  | "SETTINGS_ASSET"
  | "INSUFFICIENT_TREASURY_FUNDS"
  | "FUNDS_RESERVED"
  // payroll funding
  | "NO_EMPLOYEES"
  | "INVALID_MONTHS"
  | "INVALID_PAYDAY"
  | "INVALID_PAYOUT_ADDRESS"
  | "DUPLICATE_PAYOUT_ADDRESS"
  // reward drops
  | "INVALID_CSV"
  | "AMOUNT_TOO_PRECISE"
  | "DUPLICATE_RECIPIENT"
  | "TOO_MANY_RECIPIENTS"
  | "INVALID_SCHEDULE"
  | "TOO_MANY_OUTPUTS";

/** A payment that cannot be prepared, with the code the API answers. */
export class PaymentError extends Error {
  constructor(
    readonly code: PaymentErrorCode,
    message: string,
    readonly details: Record<string, string | string[]> = {},
  ) {
    super(message);
    this.name = "PaymentError";
  }
}

/** `txHash#index`, the form reservations are stored in. */
export const refKey = (r: { txHash: string; outputIndex: number }) => `${r.txHash}#${r.outputIndex}`;
const utxoKey = (u: UTxO) => refKey(u.input);

/** A UTxO's value by unit. */
export function valueOf(u: UTxO): UnitAmounts {
  const out: UnitAmounts = { lovelace: 0n };
  for (const a of u.output.amount) out[a.unit] = (out[a.unit] ?? 0n) + BigInt(a.quantity);
  return out;
}

function add(a: UnitAmounts, b: UnitAmounts): UnitAmounts {
  const out = { ...a };
  for (const [unit, q] of Object.entries(b)) out[unit] = (out[unit] ?? 0n) + q;
  return out;
}

function sub(a: UnitAmounts, b: UnitAmounts): UnitAmounts {
  const out = { ...a };
  for (const [unit, q] of Object.entries(b)) out[unit] = (out[unit] ?? 0n) - q;
  return out;
}

const isZero = (a: UnitAmounts) => Object.values(a).every((q) => q === 0n);
const hasTokens = (a: UnitAmounts) => Object.entries(a).some(([u, q]) => u !== "lovelace" && q !== 0n);

/** Units → ledger assets ("" / "" for lovelace), zero quantities dropped. */
export function toLedgerAssets(a: UnitAmounts): Assets {
  const out: Assets = {};
  for (const [unit, q] of Object.entries(a)) {
    if (q === 0n) continue;
    const [policy, name] = unit === "lovelace" ? ["", ""] : [unit.slice(0, 56), unit.slice(56)];
    (out[policy] ??= {})[name] = q;
  }
  return out;
}

/** Ledger assets → units. */
export function fromLedgerAssets(a: Assets): UnitAmounts {
  const out: UnitAmounts = { lovelace: 0n };
  for (const [policy, names] of Object.entries(a)) {
    for (const [name, q] of Object.entries(names)) {
      const unit = policy === "" ? "lovelace" : policy + name;
      out[unit] = (out[unit] ?? 0n) + q;
    }
  }
  return out;
}

/** The least lovelace an output with `value` (and its address and datum) must hold. */
export function minLovelace(o: TxOutput, networkId: 0 | 1, coinsPerUtxoSize: number): bigint {
  let lovelace = o.assets[""]?.[""] ?? 0n;
  // The lovelace's own encoding counts toward the size: settle on a fixed point.
  for (let i = 0; i < 4; i++) {
    const assets = { ...o.assets, "": { "": lovelace } };
    const part = outputPart({ ...o, assets }, networkId);
    const min = minCoin(part as Parameters<typeof minCoin>[0], { coinsPerUtxoSize });
    if (min <= lovelace) return min;
    lovelace = min;
  }
  return lovelace;
}

/**
 * Reads a recipient: a bech32 Cardano address of `networkId` whose payment part is a key.
 * Script recipients need a datum and a recipe of their own (payroll, a DEX order).
 */
export function recipientAddress(bech32: string, networkId: 0 | 1): Address {
  const wantTest = networkId === 0;
  if (!/^addr(_test)?1[02-9ac-hj-np-z]+$/.test(bech32)) {
    throw new PaymentError("INVALID_RECIPIENT", "That is not a Cardano address (addr… or addr_test…).");
  }
  if (bech32.startsWith("addr_test1") !== wantTest) {
    throw new PaymentError(
      "WRONG_NETWORK",
      `That address is for ${wantTest ? "mainnet" : "a test network"}; this treasury is on ${wantTest ? "a test network" : "mainnet"}.`,
    );
  }
  let address: Address;
  try {
    deserializeAddress(bech32);
    address = fromBech32(bech32);
  } catch {
    throw new PaymentError("INVALID_RECIPIENT", "That Cardano address cannot be read.");
  }
  if (address.payment.type !== "key" || !address.payment.hash) {
    throw new PaymentError(
      "INVALID_RECIPIENT",
      "That address belongs to a script. This form sends ordinary payments to a wallet address.",
    );
  }
  return address;
}

export type PaymentRequest = {
  /** bech32 address of a wallet (key payment part). */
  recipient: string;
  /** `lovelace` or policy id + asset name, hex. */
  unit: string;
  /** In the asset's smallest unit. */
  quantity: bigint;
};

export type PreparePaymentArgs = {
  /** The account's script hash. */
  accountHash: string;
  /** The account's address, bech32: where the change goes back. */
  accountAddress: string;
  networkId: 0 | 1;
  /** Every UTxO at the account address, as read now. */
  utxos: readonly UTxO[];
  /** Out refs (`txHash#index`) other pending proposals hold: never selected. */
  reserved: ReadonlySet<string>;
  request: PaymentRequest;
  coinsPerUtxoSize: number;
};

export type PreparedPayment = {
  /** The account UTxOs to spend, in selection order. */
  inputs: UTxO[];
  refs: OutRef[];
  /** The approved outputs: the recipient's first, then the change when there is any. */
  outputs: TxOutput[];
  /** What the recipient gets: the asset, plus its accompanying lovelace for a token. */
  recipientValue: UnitAmounts;
  /** Lovelace that goes with a token payment (0 for ADA). */
  accompanyingLovelace: bigint;
  /** What leaves the account: `recipientValue`. */
  debit: UnitAmounts;
  /** What the change output brings back, empty (all zero) when there is none. */
  remainder: UnitAmounts;
  /** The least lovelace the recipient's output needs. */
  recipientMinLovelace: bigint;
  /** `spendDigest(accountHash, refs, outputs)`, lowercase hex. */
  digest: string;
};

export type PrepareOutputsArgs = {
  /** The account's script hash. */
  accountHash: string;
  /** The account's address, bech32: where the change goes back. */
  accountAddress: string;
  networkId: 0 | 1;
  /** Every UTxO at the account address, as read now. */
  utxos: readonly UTxO[];
  /** Out refs (`txHash#index`) other pending proposals hold: never selected. */
  reserved: ReadonlySet<string>;
  /** The outputs the account pays, each already holding its lovelace, in approved order. */
  requested: readonly TxOutput[];
  coinsPerUtxoSize: number;
  /** The `INSUFFICIENT_TREASURY_FUNDS` message, from what is available and what is needed. */
  insufficientMessage?: (available: UnitAmounts, need: UnitAmounts) => string;
};

export type PreparedOutputs = {
  /** The account UTxOs to spend, in selection order. */
  inputs: UTxO[];
  refs: OutRef[];
  /** The approved outputs: `requested`, then the change when there is any. */
  outputs: TxOutput[];
  /** What leaves the account: the requested outputs' value. */
  debit: UnitAmounts;
  /** What the change output brings back, empty (all zero) when there is none. */
  remainder: UnitAmounts;
  /** `spendDigest(accountHash, refs, outputs)`, lowercase hex. */
  digest: string;
};

/**
 * Picks the account UTxOs that pay `requested`, and the approved outputs, or throws a
 * `PaymentError`.
 *
 * - The settings UTxO and the reserved ones are never selected, and no output may carry the
 *   settings token.
 * - Fewer inputs first: UTxOs richest in the paid tokens come first (then in lovelace, then by
 *   out ref, so the choice is deterministic), and inputs are added until every requested output
 *   and a valid change output are covered.
 * - Every selected input is spent in full: what the requested outputs do not take goes back to
 *   the account in one change output, tokens included. No dust is given away as fee.
 */
export function prepareOutputs(a: PrepareOutputsArgs): PreparedOutputs {
  const { networkId, coinsPerUtxoSize } = a;
  const settingsUnit = a.accountHash + SETTINGS_TOKEN_NAME;
  const debit = a.requested.reduce((s, o) => add(s, fromLedgerAssets(o.assets)), { lovelace: 0n } as UnitAmounts);
  if ((debit[settingsUnit] ?? 0n) !== 0n) {
    throw new PaymentError("SETTINGS_ASSET", "The treasury's settings token cannot be sent.");
  }

  const account = fromBech32(a.accountAddress);
  const changeOutput = (value: UnitAmounts): TxOutput => ({
    address: account,
    assets: toLedgerAssets(value),
    datum: { type: "none" },
    referenceScript: null,
  });

  /** The change of `selected`, or null when it cannot make valid outputs. */
  const settle = (selected: UTxO[]) => {
    const total = selected.reduce((sum, u) => add(sum, valueOf(u)), { lovelace: 0n } as UnitAmounts);
    const rest = sub(total, debit);
    if (Object.values(rest).some((q) => q < 0n)) return null;
    if (isZero(rest)) return { total, rest };
    const min = minLovelace(changeOutput(rest), networkId, coinsPerUtxoSize);
    return (rest.lovelace ?? 0n) >= min ? { total, rest } : null;
  };

  const tokenUnits = Object.keys(debit)
    .filter((u) => u !== "lovelace" && debit[u] !== 0n)
    .sort();
  const orderUnits = [...tokenUnits, "lovelace"];
  const spendable = (u: UTxO) => !valueOf(u)[settingsUnit];
  const order = (x: UTxO, y: UTxO) => {
    const vx = valueOf(x);
    const vy = valueOf(y);
    for (const unit of orderUnits) {
      const d = (vy[unit] ?? 0n) - (vx[unit] ?? 0n);
      if (d !== 0n) return d > 0n ? 1 : -1;
    }
    return utxoKey(x) < utxoKey(y) ? -1 : utxoKey(x) > utxoKey(y) ? 1 : 0;
  };
  const select = (pool: UTxO[]) => {
    const selected: UTxO[] = [];
    for (const u of [...pool].sort(order)) {
      selected.push(u);
      const settled = settle(selected);
      if (settled) return { selected, ...settled };
    }
    return null;
  };

  const owned = a.utxos.filter(spendable);
  const available = owned.filter((u) => !a.reserved.has(utxoKey(u)));
  const chosen = select(available);
  if (!chosen) {
    const all = select(owned);
    if (all) {
      throw new PaymentError(
        "FUNDS_RESERVED",
        "The treasury holds enough, but pending proposals hold the funds this payment needs. Wait for them, or pay less.",
        { reservedUtxos: owned.filter((u) => a.reserved.has(utxoKey(u))).map(utxoKey) },
      );
    }
    const have = sumOf(available);
    throw new PaymentError(
      "INSUFFICIENT_TREASURY_FUNDS",
      a.insufficientMessage?.(have, debit) ??
        "The treasury does not hold enough for this transaction and the ADA each output must carry.",
      { available: have.lovelace?.toString() ?? "0" },
    );
  }

  const outputs: TxOutput[] = [...a.requested];
  if (!isZero(chosen.rest)) outputs.push(changeOutput(chosen.rest));
  assertConserved(chosen.selected, outputs);
  const refs = chosen.selected.map((u) => ({ txHash: u.input.txHash, index: u.input.outputIndex }));
  return {
    inputs: chosen.selected,
    refs,
    outputs,
    debit,
    remainder: chosen.rest,
    digest: bytesToHex(spendDigest(a.accountHash, refs, outputs)),
  };
}

/**
 * Picks the account UTxOs for a payment and the approved outputs, or throws a `PaymentError`:
 * the recipient's output, with the lovelace a token payment needs, through `prepareOutputs`.
 */
export function preparePayment(a: PreparePaymentArgs): PreparedPayment {
  const { request, networkId, coinsPerUtxoSize } = a;
  const recipient = recipientAddress(request.recipient, networkId);
  const settingsUnit = a.accountHash + SETTINGS_TOKEN_NAME;
  if (request.unit === settingsUnit) {
    throw new PaymentError("SETTINGS_ASSET", "The treasury's settings token cannot be sent.");
  }
  if (request.quantity <= 0n) {
    throw new PaymentError("AMOUNT_TOO_SMALL", "Enter an amount greater than zero.");
  }

  // The recipient's output: the asset, plus the lovelace it needs.
  const isAda = request.unit === "lovelace";
  const recipientOutput = (lovelace: bigint): TxOutput => ({
    address: recipient,
    assets: toLedgerAssets(isAda ? { lovelace } : { lovelace, [request.unit]: request.quantity }),
    datum: { type: "none" },
    referenceScript: null,
  });
  const recipientMin = minLovelace(recipientOutput(isAda ? request.quantity : 0n), networkId, coinsPerUtxoSize);
  if (isAda && request.quantity < recipientMin) {
    throw new PaymentError(
      "AMOUNT_TOO_SMALL",
      `An ADA payment must be at least ${formatAda(recipientMin)} ADA: the minimum a Cardano output holds.`,
      { minimum: recipientMin.toString() },
    );
  }
  const recipientValue: UnitAmounts = isAda
    ? { lovelace: request.quantity }
    : { lovelace: recipientMin, [request.unit]: request.quantity };

  const prepared = prepareOutputs({
    accountHash: a.accountHash,
    accountAddress: a.accountAddress,
    networkId,
    utxos: a.utxos,
    reserved: a.reserved,
    requested: [recipientOutput(recipientValue.lovelace!)],
    coinsPerUtxoSize,
    insufficientMessage: (have, need) => insufficientMessage(have, need, isAda),
  });
  return {
    ...prepared,
    recipientValue,
    accompanyingLovelace: isAda ? 0n : recipientMin,
    debit: recipientValue,
    recipientMinLovelace: recipientMin,
  };
}

const sumOf = (us: readonly UTxO[]) => us.reduce((s, u) => add(s, valueOf(u)), { lovelace: 0n } as UnitAmounts);

function insufficientMessage(have: UnitAmounts, need: UnitAmounts, isAda: boolean): string {
  if (isAda && (have.lovelace ?? 0n) >= (need.lovelace ?? 0n) && !hasTokens(have)) {
    return (
      `Paying ${formatAda(need.lovelace!)} ADA would leave less in the treasury than a Cardano output must hold. ` +
      `Send all ${formatAda(have.lovelace!)} ADA, or leave at least about 1 ADA behind.`
    );
  }
  return "The treasury does not hold enough for this payment and the ADA each output must carry.";
}

/** The account value spent equals the approved outputs, unit by unit. */
export function assertConserved(inputs: readonly UTxO[], outputs: readonly TxOutput[]): void {
  const spent = sumOf(inputs);
  const sent = outputs.reduce((s, o) => add(s, fromLedgerAssets(o.assets)), { lovelace: 0n } as UnitAmounts);
  const diff = sub(spent, sent);
  if (!isZero(diff)) {
    throw new Error(`account value is not conserved: ${JSON.stringify(diff, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  }
}

/** Lovelace as ADA, without trailing zeros: 1500000 → "1.5". */
export const formatAda = (lovelace: bigint) => {
  const whole = lovelace / 1_000_000n;
  const frac = (lovelace % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
};

// ------------------------------------------------------------- persistence

/** An approved output as JSON: bech32 address, integer strings, datum as CBOR hex. */
export type StoredOutput = {
  address: string;
  assets: { unit: string; quantity: string }[];
  datum: { type: "none" } | { type: "inline"; cbor: string } | { type: "hash"; hash: string; cbor: string };
};

export function storeOutputs(outputs: readonly TxOutput[], networkId: 0 | 1): StoredOutput[] {
  return outputs.map((o) => {
    if (o.referenceScript) throw new Error("reference scripts are not stored");
    const datum: StoredOutput["datum"] =
      o.datum.type === "none"
        ? { type: "none" }
        : o.datum.type === "inline"
          ? { type: "inline", cbor: serialiseHex(o.datum.data) }
          : (() => {
              if (!o.datum.data) throw new Error("a datum hash output is stored with its datum");
              return { type: "hash" as const, hash: o.datum.hash, cbor: serialiseHex(o.datum.data) };
            })();
    return {
      address: toBech32(o.address, networkId),
      assets: toMeshAssets(o.assets).map((x) => ({ unit: x.unit, quantity: x.quantity })),
      datum,
    };
  });
}

export function loadOutputs(stored: readonly StoredOutput[]): TxOutput[] {
  return stored.map((s) => {
    const units: UnitAmounts = { lovelace: 0n };
    for (const x of s.assets) units[x.unit] = (units[x.unit] ?? 0n) + BigInt(x.quantity);
    const datum: TxOutput["datum"] =
      s.datum.type === "none"
        ? { type: "none" }
        : s.datum.type === "inline"
          ? { type: "inline", data: deserialiseHex(s.datum.cbor) }
          : { type: "hash", hash: s.datum.hash, data: deserialiseHex(s.datum.cbor) };
    return { address: fromBech32(s.address), assets: toLedgerAssets(units), datum, referenceScript: null };
  });
}

/** Unit amounts as the API states them: integer strings, zeros dropped, lovelace first. */
export function amountsView(a: UnitAmounts): { unit: string; quantity: string }[] {
  return Object.entries(a)
    .filter(([, q]) => q !== 0n)
    .sort(([x], [y]) => (x === "lovelace" ? -1 : y === "lovelace" ? 1 : x < y ? -1 : 1))
    .map(([unit, q]) => ({ unit, quantity: q.toString() }));
}
