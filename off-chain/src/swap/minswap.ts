// A swap from the treasury on Minswap DEX V2 (PRD R8, spec/swap.md): one order output among the
// treasury spend's approved outputs. Minswap's batcher later spends the order against the pool
// and pays the result back to the treasury address, where it is treasury funds with no further
// step. Nothing here talks to Minswap: the pool is read from the chain, the quote is computed
// with the pool validator's own formula, and the order datum is encoded here from its on-chain
// type (minswap-dex-v2, `lib/amm_dex_v2/types.ak`), not with Minswap's SDK.
//
// The order is "swap exact in", killable: if the pool has moved past the slippage when the
// batcher gets to it, the batcher refunds it to the treasury instead of leaving it pending. Its
// canceller is the treasury itself (`OAMSpendScript`): cancelling needs a treasury input, so the
// treasury's M-of-N. `OAMWithdrawScript` would not do: the smart account has a withdraw path
// anyone may call (compounding rewards), which would let anyone cancel the order.

import { sha3_256 } from "@noble/hashes/sha3";
import type { UTxO } from "@meshsdk/core";
import { fromBech32 } from "../contracts.js";
import { bytesToHex, constr, deserialiseHex, hexToBytes, int, type PData } from "../plutus/data.js";
import { addressData, type Address, type TxOutput } from "../plutus/ledger.js";
import {
  minLovelace,
  type PreparedOutputs,
  prepareOutputs,
  recipientAddress,
  toLedgerAssets,
  type UnitAmounts,
} from "../smart-account/payment.js";

/** Minswap DEX V2 on preprod (minswap/sdk `src/types/constants.ts`, `DexV2Constant.CONFIG`). */
export const MINSWAP_V2_PREPROD = {
  /** Order validator: orders sit at its enterprise address. */
  orderScriptHash: "da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a",
  /** Pool validator: every pool sits at this one address. */
  poolAddress:
    "addr_test1zrtt4xm4p84vse3g3l6swtf2rqs943t0w39ustwdszxt3l5rajt8r8wqtygrfduwgukk73m5gcnplmztc5tl5ngy0upqhns793",
  /** Policy of the LP tokens, and of the token each genuine pool holds ("MSP"). */
  lpPolicyId: "d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b",
  poolAuthAssetName: "4d5350",
} as const;

export type MinswapV2Config = typeof MINSWAP_V2_PREPROD;

/** The lovelace an order holds for the batcher's own output, returned with the result. */
export const ORDER_DEPOSIT = 2_000_000n;
/** What the batcher may keep for executing a swap (`max_batcher_fee`). */
export const BATCHER_FEE = 2_000_000n;
/** Trading fees are a numerator over this. */
export const FEE_DENOMINATOR = 10_000n;
/** The most slippage a proposal may accept: 10%. */
export const MAX_SLIPPAGE_BPS = 1_000;

export type SwapErrorCode =
  | "SWAP_UNAVAILABLE"
  | "NO_POOL"
  | "INVALID_SWAP"
  | "INVALID_SLIPPAGE"
  | "SWAP_TOO_SMALL";

/** A swap that cannot be prepared, with the code the API answers. */
export class SwapError extends Error {
  constructor(
    readonly code: SwapErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SwapError";
  }
}

/** The DEX V2 deployment of a network; Khoom runs swaps on preprod only. */
export function minswapV2(networkId: 0 | 1): MinswapV2Config {
  if (networkId !== 0) {
    throw new SwapError("SWAP_UNAVAILABLE", "Swaps are only available on preprod for now.");
  }
  return MINSWAP_V2_PREPROD;
}

// ------------------------------------------------------------------- pools

export type MinswapPool = {
  ref: { txHash: string; outputIndex: number };
  /** Units: `lovelace`, or policy id + asset name hex. ADA, when present, is always asset A. */
  assetA: string;
  assetB: string;
  /** The datum's reserves: the UTxO also holds the pool's deposit and accrued fees. */
  reserveA: bigint;
  reserveB: bigint;
  /** Trading fee over `FEE_DENOMINATOR`, when the input is A / when it is B. */
  feeA: bigint;
  feeB: bigint;
};

type Constr = { constr: number; fields: PData[] };
const isConstr = (d: PData): d is Constr =>
  typeof d === "object" && d !== null && !Array.isArray(d) && !(d instanceof Uint8Array) && "constr" in d;
const asConstr = (d: PData | undefined): Constr => {
  if (d === undefined || !isConstr(d)) throw new Error("not a constructor");
  return d;
};
const asInt = (d: PData | undefined): bigint => {
  if (typeof d !== "bigint") throw new Error("not an integer");
  return d;
};
const asHex = (d: PData | undefined): string => {
  if (!(d instanceof Uint8Array)) throw new Error("not bytes");
  return bytesToHex(d);
};
/** `Asset { policy_id, asset_name }` → a unit. */
const unitOfAsset = (d: PData | undefined): string => {
  const [policy, name] = asConstr(d).fields;
  const p = asHex(policy);
  return p === "" ? "lovelace" : p + asHex(name);
};

/**
 * A Minswap V2 pool from one of its UTxOs, or null when the UTxO is not a genuine pool: it must
 * sit at the pool address, hold the pool authentication token and carry the pool datum
 * (`PoolDatum`: batching credential, asset A, asset B, total liquidity, reserve A, reserve B,
 * fee A, fee B, fee sharing, dynamic fee).
 */
export function readPool(utxo: UTxO, config: MinswapV2Config = MINSWAP_V2_PREPROD): MinswapPool | null {
  if (utxo.output.address !== config.poolAddress) return null;
  const auth = config.lpPolicyId + config.poolAuthAssetName;
  if (!utxo.output.amount.some((a) => a.unit === auth && BigInt(a.quantity) === 1n)) return null;
  if (!utxo.output.plutusData) return null;
  try {
    const datum = asConstr(deserialiseHex(utxo.output.plutusData));
    if (datum.constr !== 0 || datum.fields.length < 8) return null;
    const f = datum.fields;
    return {
      ref: { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex },
      assetA: unitOfAsset(f[1]),
      assetB: unitOfAsset(f[2]),
      reserveA: asInt(f[4]),
      reserveB: asInt(f[5]),
      feeA: asInt(f[6]),
      feeB: asInt(f[7]),
    };
  } catch {
    return null;
  }
}

/** The pool of the ADA / `token` pair among `utxos`, or null. */
export function findAdaPool(
  utxos: readonly UTxO[],
  token: string,
  config: MinswapV2Config = MINSWAP_V2_PREPROD,
): MinswapPool | null {
  for (const utxo of utxos) {
    const pool = readPool(utxo, config);
    if (pool && pool.assetA === "lovelace" && pool.assetB === token) return pool;
  }
  return null;
}

const assetBytes = (unit: string) =>
  unit === "lovelace" ? new Uint8Array() : hexToBytes(unit);

/**
 * The LP token name of a pair: `sha3_256(sha3_256(A) ‖ sha3_256(B))`, A and B being policy id ‖
 * asset name with the pair sorted (ADA first). It names the pool in the order datum.
 */
export function lpAssetName(unitA: string, unitB: string): string {
  const [a, b] = [unitA, unitB].sort((x, y) =>
    x === "lovelace" ? -1 : y === "lovelace" ? 1 : x < y ? -1 : x > y ? 1 : 0,
  );
  const ha = sha3_256(assetBytes(a!));
  const hb = sha3_256(assetBytes(b!));
  const joined = new Uint8Array(ha.length + hb.length);
  joined.set(ha);
  joined.set(hb, ha.length);
  return bytesToHex(sha3_256(joined));
}

// -------------------------------------------------------------------- math

/** What `amountIn` buys from a pool, as the pool validator computes it (floor). */
export function amountOut(a: {
  reserveIn: bigint;
  reserveOut: bigint;
  amountIn: bigint;
  feeNumerator: bigint;
}): bigint {
  const diff = FEE_DENOMINATOR - a.feeNumerator;
  const inWithFee = diff * a.amountIn;
  return (inWithFee * a.reserveOut) / (FEE_DENOMINATOR * a.reserveIn + inWithFee);
}

/** The least an order accepts: `out / (1 + slippage)`, rounded down. */
export function minimumReceive(out: bigint, slippageBps: number): bigint {
  return (out * 10_000n) / (10_000n + BigInt(slippageBps));
}

// ------------------------------------------------------------------- order

export type SwapDirection = "a_to_b" | "b_to_a";

export type OrderTerms = {
  /** The treasury: canceller, and where the result and any refund go. */
  treasuryHash: string;
  treasuryAddress: Address;
  pool: Pick<MinswapPool, "assetA" | "assetB">;
  direction: SwapDirection;
  amountIn: bigint;
  minimumReceive: bigint;
};

const bool = (b: boolean): PData => constr(b ? 1 : 0);
const NO_DATUM = constr(0);

/** Every field of an `OrderDatum` with a `SwapExactIn` step, as Khoom and others use it. */
export type OrderDatumFields = {
  /** `OAMSignature` (key hash) or `OAMSpendScript` (script hash). */
  canceller: { type: "key" | "spend_script"; hash: string };
  refundReceiver: Address;
  successReceiver: Address;
  lpAssetName: string;
  aToB: boolean;
  amountIn: bigint;
  minimumReceive: bigint;
  killable: boolean;
  maxBatcherFee: bigint;
};

/**
 * An `OrderDatum` (minswap-dex-v2 `types.ak`): canceller, refund receiver and its datum, success
 * receiver and its datum (no datum here), LP asset, `SwapExactIn` step, max batcher fee, and no
 * expiry. Bool is `False = 0`, `True = 1`; Option is `Some = 0`, `None = 1`.
 */
export function encodeOrderDatum(f: OrderDatumFields, config: MinswapV2Config = MINSWAP_V2_PREPROD): PData {
  return constr(0, [
    constr(f.canceller.type === "key" ? 0 : 1, [hexToBytes(f.canceller.hash)]),
    addressData(f.refundReceiver),
    NO_DATUM,
    addressData(f.successReceiver),
    NO_DATUM,
    constr(0, [hexToBytes(config.lpPolicyId), hexToBytes(f.lpAssetName)]),
    constr(0, [bool(f.aToB), constr(0, [int(f.amountIn)]), int(f.minimumReceive), bool(f.killable)]),
    int(f.maxBatcherFee),
    constr(1),
  ]);
}

/**
 * Khoom's order datum: canceller `OAMSpendScript(treasury)`, the treasury as refund and success
 * receiver, the pool's LP asset, a killable `SwapExactIn`, the batcher fee.
 */
export function orderDatum(t: OrderTerms, config: MinswapV2Config = MINSWAP_V2_PREPROD): PData {
  return encodeOrderDatum(
    {
      canceller: { type: "spend_script", hash: t.treasuryHash },
      refundReceiver: t.treasuryAddress,
      successReceiver: t.treasuryAddress,
      lpAssetName: lpAssetName(t.pool.assetA, t.pool.assetB),
      aToB: t.direction === "a_to_b",
      amountIn: t.amountIn,
      minimumReceive: t.minimumReceive,
      killable: true,
      maxBatcherFee: BATCHER_FEE,
    },
    config,
  );
}

/** The order output: the swapped amount, the batcher fee and the deposit, at the order address. */
export function orderOutput(t: OrderTerms, config: MinswapV2Config = MINSWAP_V2_PREPROD): TxOutput {
  const unitIn = t.direction === "a_to_b" ? t.pool.assetA : t.pool.assetB;
  const value: UnitAmounts = { lovelace: ORDER_DEPOSIT + BATCHER_FEE };
  value[unitIn] = (value[unitIn] ?? 0n) + t.amountIn;
  return {
    address: { payment: { type: "script", hash: config.orderScriptHash }, stake: null },
    assets: toLedgerAssets(value),
    datum: { type: "inline", data: orderDatum(t, config) },
    referenceScript: null,
  };
}

// ----------------------------------------------------------------- prepare

export type PrepareSwapArgs = {
  accountHash: string;
  /** bech32; where the result, any refund and the change go. */
  accountAddress: string;
  networkId: 0 | 1;
  utxos: readonly UTxO[];
  reserved: ReadonlySet<string>;
  coinsPerUtxoSize: number;
  pool: MinswapPool;
  /** The unit paid in: one of the pool's two assets. */
  unitIn: string;
  amountIn: bigint;
  slippageBps: number;
  /**
   * Khoom's fee in lovelace to `address` (spec/swap.md, "The Khoom fee"), or none. A fee below
   * the ADA an output must hold is dropped rather than raised (`swapFeeOutput`).
   */
  fee?: SwapFeeRequest | null;
};

/** Khoom's fee on a swap: `lovelace` to `address`, bech32. */
export type SwapFeeRequest = { address: string; lovelace: bigint };

export type SwapQuote = {
  unitIn: string;
  unitOut: string;
  amountIn: bigint;
  /** What the pool would pay now. */
  expectedOut: bigint;
  /** The least the order accepts; below it the batcher refunds the order. */
  minimumReceive: bigint;
  slippageBps: number;
  /** The pool's trading fee for this direction, over `FEE_DENOMINATOR`. */
  feeNumerator: bigint;
  /** How far `expectedOut` is below the pool's spot price, fee included, in basis points. */
  priceImpactBps: number;
  batcherFee: bigint;
  deposit: bigint;
};

export type PreparedSwap = PreparedOutputs & {
  quote: SwapQuote;
  order: TxOutput;
  /** The fee output's content, null when the swap carries none. */
  fee: SwapFeeRequest | null;
};

/**
 * The output paying Khoom's fee on a swap: ADA only, to a key address of `networkId`, no datum.
 * Null when `lovelace` is below what such an output must hold: a fee that small is not charged.
 */
export function swapFeeOutput(
  fee: SwapFeeRequest,
  networkId: 0 | 1,
  coinsPerUtxoSize: number,
): TxOutput | null {
  if (fee.lovelace <= 0n) return null;
  const output: TxOutput = {
    address: recipientAddress(fee.address, networkId),
    assets: toLedgerAssets({ lovelace: fee.lovelace }),
    datum: { type: "none" },
    referenceScript: null,
  };
  return fee.lovelace < minLovelace(output, networkId, coinsPerUtxoSize) ? null : output;
}

/** The quote of a swap against a pool, or a `SwapError`. */
export function quoteSwap(
  pool: MinswapPool,
  unitIn: string,
  amountIn: bigint,
  slippageBps: number,
): SwapQuote & { direction: SwapDirection } {
  if (unitIn !== pool.assetA && unitIn !== pool.assetB) {
    throw new SwapError("INVALID_SWAP", "This pool does not trade that asset.");
  }
  if (amountIn <= 0n) throw new SwapError("INVALID_SWAP", "Swap a positive amount.");
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new SwapError(
      "INVALID_SLIPPAGE",
      `Slippage is between 0.01% and ${MAX_SLIPPAGE_BPS / 100}%.`,
    );
  }
  const direction: SwapDirection = unitIn === pool.assetA ? "a_to_b" : "b_to_a";
  const [reserveIn, reserveOut, feeNumerator] =
    direction === "a_to_b"
      ? [pool.reserveA, pool.reserveB, pool.feeA]
      : [pool.reserveB, pool.reserveA, pool.feeB];
  const expectedOut = amountOut({ reserveIn, reserveOut, amountIn, feeNumerator });
  const min = minimumReceive(expectedOut, slippageBps);
  if (min <= 0n) {
    throw new SwapError("SWAP_TOO_SMALL", "This amount buys nothing from the pool: swap more.");
  }
  const spot = (amountIn * reserveOut) / reserveIn;
  const priceImpactBps = spot > 0n ? Number(((spot - expectedOut) * 10_000n) / spot) : 0;
  return {
    direction,
    unitIn,
    unitOut: direction === "a_to_b" ? pool.assetB : pool.assetA,
    amountIn,
    expectedOut,
    minimumReceive: min,
    slippageBps,
    feeNumerator,
    priceImpactBps,
    batcherFee: BATCHER_FEE,
    deposit: ORDER_DEPOSIT,
  };
}

/**
 * Picks the treasury UTxOs that pay a swap order and the approved outputs (the order, then
 * Khoom's fee when there is one, then the change), with the quote it was priced at. Throws a
 * `SwapError` or a `PaymentError`.
 */
export function prepareSwap(a: PrepareSwapArgs): PreparedSwap {
  const config = minswapV2(a.networkId);
  const { direction, ...quote } = quoteSwap(a.pool, a.unitIn, a.amountIn, a.slippageBps);
  const order = orderOutput(
    {
      treasuryHash: a.accountHash,
      treasuryAddress: fromBech32(a.accountAddress),
      pool: a.pool,
      direction,
      amountIn: a.amountIn,
      minimumReceive: quote.minimumReceive,
    },
    config,
  );
  const feeOutput = a.fee ? swapFeeOutput(a.fee, a.networkId, a.coinsPerUtxoSize) : null;
  const prepared = prepareOutputs({
    accountHash: a.accountHash,
    accountAddress: a.accountAddress,
    networkId: a.networkId,
    utxos: a.utxos,
    reserved: a.reserved,
    requested: feeOutput ? [order, feeOutput] : [order],
    coinsPerUtxoSize: a.coinsPerUtxoSize,
    insufficientMessage: () =>
      feeOutput
        ? "The treasury does not hold enough for this swap, its 2 ADA batcher fee, the 2 ADA deposit that comes back with the result and the Khoom fee."
        : "The treasury does not hold enough for this swap, its 2 ADA batcher fee and the 2 ADA deposit that comes back with the result.",
  });
  return { ...prepared, quote, order, fee: feeOutput && a.fee ? a.fee : null };
}
