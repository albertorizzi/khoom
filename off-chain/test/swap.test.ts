import { DEFAULT_PROTOCOL_PARAMETERS, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { fromBech32, smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import { serialiseHex } from "../src/plutus/data.js";
import { SETTINGS_TOKEN_NAME } from "../src/smart-account/intent.js";
import { fromLedgerAssets, PaymentError } from "../src/smart-account/payment.js";
import {
  amountOut,
  BATCHER_FEE,
  encodeOrderDatum,
  findAdaPool,
  lpAssetName,
  MINSWAP_V2_PREPROD,
  minimumReceive,
  ORDER_DEPOSIT,
  prepareSwap,
  quoteSwap,
  readPool,
  SwapError,
} from "../src/swap/minswap.js";

// ------------------------------------------------------------------ prepare

const script = smartAccountScript({ txHash: "ab".repeat(32), index: 0 }, 0);
const accountAddress = toBech32(smartAccountAddress(script.hash, "self"), 0);
const utxo = (index: number, amount: UTxO["output"]["amount"]): UTxO => ({
  input: { txHash: "cd".repeat(32), outputIndex: index },
  output: { address: accountAddress, amount },
});
const settings = utxo(0, [
  { unit: "lovelace", quantity: "2000000" },
  { unit: script.hash + SETTINGS_TOKEN_NAME, quantity: "1" },
]);
const funds = utxo(1, [{ unit: "lovelace", quantity: "500000000" }]);

// Read from preprod on 12 Dec 2026: the ADA / tUSDM pool, and an ADA → tUSDM order the batcher
// executed against it (tx 0c72ff61…ace8).
const TUSDM = "11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca902140014df10745553444d";
const TUSDM_LP = "9e31ea789e7067d3ea0b557c6b088a896d21e4d88054d7c191d8cd06a8ea8398";
const POOL_DATUM =
  "d8799fd8799fd87a9f581cfb39ea6bb975ea6de4a2c51572234dc584c89beccc09a49934389e51ffffd8799f4040ffd8799f581c11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca90214490014df10745553444dff1b000000465c84f42c1b000000592c8602a21b0000003787ea63a8181e181ed8799f190682ffd87980ff";
const ORDER_DATUM =
  "d8799fd8799f581c78a06c29b65d9c9986aa7e0c98f2943586e1723bd6f035010fd62cedffd8799fd8799f581c78a06c29b65d9c9986aa7e0c98f2943586e1723bd6f035010fd62cedffd8799fd8799fd8799f581c06b9f5b8af0733247768c526f1febfd4afa6d9f9ea37c022ce522186ffffffffd87980d8799fd8799f581c78a06c29b65d9c9986aa7e0c98f2943586e1723bd6f035010fd62cedffd8799fd8799fd8799f581c06b9f5b8af0733247768c526f1febfd4afa6d9f9ea37c022ce522186ffffffffd87980d8799f581cd6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b58209e31ea789e7067d3ea0b557c6b088a896d21e4d88054d7c191d8cd06a8ea8398ffd8799fd87a80d8799f1a001e8480ff1a0012c1f9d87980ff1a001e8480d87a80ff";

const poolUtxo = (overrides: Partial<UTxO["output"]> = {}): UTxO => ({
  input: {
    txHash: "0c72ff610689ec3ebb6bcb78711ec06d21039aecd49970750aeaf7ba9f99ace8",
    outputIndex: 1,
  },
  output: {
    address: MINSWAP_V2_PREPROD.poolAddress,
    amount: [
      { unit: "lovelace", quantity: "383003972684" },
      { unit: TUSDM, quantity: "238503486376" },
      { unit: MINSWAP_V2_PREPROD.lpPolicyId + MINSWAP_V2_PREPROD.poolAuthAssetName, quantity: "1" },
      { unit: MINSWAP_V2_PREPROD.lpPolicyId + TUSDM_LP, quantity: "9223371734654847965" },
    ],
    plutusData: POOL_DATUM,
    ...overrides,
  },
});

describe("Minswap V2 encodings", () => {
  it("names a pair's LP token as the pool does", () => {
    expect(lpAssetName("lovelace", TUSDM)).toBe(TUSDM_LP);
    expect(lpAssetName(TUSDM, "lovelace")).toBe(TUSDM_LP);
  });

  it("encodes an order datum byte for byte as one the batcher executed", () => {
    const owner = fromBech32(
      toBech32(
        {
          payment: { type: "key", hash: "78a06c29b65d9c9986aa7e0c98f2943586e1723bd6f035010fd62ced" },
          stake: { type: "key", hash: "06b9f5b8af0733247768c526f1febfd4afa6d9f9ea37c022ce522186" },
        },
        0,
      ),
    );
    const datum = encodeOrderDatum({
      canceller: { type: "key", hash: "78a06c29b65d9c9986aa7e0c98f2943586e1723bd6f035010fd62ced" },
      refundReceiver: owner,
      successReceiver: owner,
      lpAssetName: TUSDM_LP,
      aToB: true,
      amountIn: 2_000_000n,
      minimumReceive: 1_229_305n,
      killable: false,
      maxBatcherFee: 2_000_000n,
    });
    expect(serialiseHex(datum)).toBe(ORDER_DATUM);
  });

  it("reads a pool's assets, reserves and fees from its datum", () => {
    expect(readPool(poolUtxo())).toEqual({
      ref: { txHash: poolUtxo().input.txHash, outputIndex: 1 },
      assetA: "lovelace",
      assetB: TUSDM,
      // Total liquidity is 302,199,927,852; the reserves follow it in the datum.
      reserveA: 382_999_069_346n,
      reserveB: 238_503_486_376n,
      feeA: 30n,
      feeB: 30n,
    });
  });

  it("refuses what is not a genuine pool", () => {
    expect(readPool(poolUtxo({ address: accountAddress }))).toBeNull();
    expect(
      readPool(poolUtxo({ amount: poolUtxo().output.amount.filter((a) => !a.unit.endsWith("4d5350")) })),
    ).toBeNull();
    expect(readPool(poolUtxo({ plutusData: undefined }))).toBeNull();
    expect(findAdaPool([poolUtxo()], TUSDM)?.assetB).toBe(TUSDM);
    expect(findAdaPool([poolUtxo()], "ff".repeat(28))).toBeNull();
  });
});

describe("Minswap V2 quote", () => {
  it("prices with the pool validator's formula", () => {
    // diff = 9970; out = 9970·in·Rout / (10000·Rin + 9970·in), floored.
    expect(
      amountOut({ reserveIn: 1_000n, reserveOut: 2_000n, amountIn: 100n, feeNumerator: 30n }),
    ).toBe((9970n * 100n * 2000n) / (10000n * 1000n + 9970n * 100n));
    expect(minimumReceive(1_000_000n, 50)).toBe(995_024n);
  });

  it("quotes ADA → tUSDM against the live pool", () => {
    const pool = readPool(poolUtxo())!;
    const q = quoteSwap(pool, "lovelace", 100_000_000n, 100);
    expect(q.direction).toBe("a_to_b");
    expect(q.unitOut).toBe(TUSDM);
    expect(q.expectedOut).toBe(
      amountOut({ reserveIn: pool.reserveA, reserveOut: pool.reserveB, amountIn: 100_000_000n, feeNumerator: 30n }),
    );
    expect(q.minimumReceive).toBe((q.expectedOut * 10_000n) / 10_100n);
    expect(q.priceImpactBps).toBeGreaterThanOrEqual(30);
  });

  it("refuses a bad slippage, an asset the pool lacks and a swap too small", () => {
    const pool = readPool(poolUtxo())!;
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SwapError).code;
      }
      return null;
    };
    expect(code(() => quoteSwap(pool, "lovelace", 1_000_000n, 0))).toBe("INVALID_SLIPPAGE");
    expect(code(() => quoteSwap(pool, "lovelace", 1_000_000n, 1_001))).toBe("INVALID_SLIPPAGE");
    expect(code(() => quoteSwap(pool, "ff".repeat(28), 1_000_000n, 50))).toBe("INVALID_SWAP");
    expect(code(() => quoteSwap(pool, "lovelace", 1n, 50))).toBe("SWAP_TOO_SMALL");
  });
});

describe("prepareSwap", () => {
  const args = {
    accountHash: script.hash,
    accountAddress,
    networkId: 0 as const,
    utxos: [settings, funds],
    reserved: new Set<string>(),
    coinsPerUtxoSize: DEFAULT_PROTOCOL_PARAMETERS.coinsPerUtxoSize,
    pool: readPool(poolUtxo())!,
    unitIn: "lovelace",
    amountIn: 100_000_000n,
    slippageBps: 100,
  };

  it("pays one order from the treasury, with the change back to it", () => {
    const swap = prepareSwap(args);
    expect(swap.inputs.map((u) => u.input.outputIndex)).toEqual([1]);
    const [order, change] = swap.outputs;
    expect(order).toBe(swap.order);
    expect(order!.address).toEqual({
      payment: { type: "script", hash: MINSWAP_V2_PREPROD.orderScriptHash },
      stake: null,
    });
    expect(fromLedgerAssets(order!.assets)).toEqual({
      lovelace: 100_000_000n + BATCHER_FEE + ORDER_DEPOSIT,
    });
    expect(order!.datum.type).toBe("inline");
    expect(toBech32(change!.address, 0)).toBe(accountAddress);
    expect(fromLedgerAssets(change!.assets)).toEqual({ lovelace: 396_000_000n });
    expect(swap.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("names the treasury as canceller, refund and success receiver, killable", () => {
    const swap = prepareSwap(args);
    const datum = swap.order.datum.type === "inline" ? swap.order.datum.data : null;
    const expected = encodeOrderDatum({
      canceller: { type: "spend_script", hash: script.hash },
      refundReceiver: fromBech32(accountAddress),
      successReceiver: fromBech32(accountAddress),
      lpAssetName: TUSDM_LP,
      aToB: true,
      amountIn: 100_000_000n,
      minimumReceive: swap.quote.minimumReceive,
      killable: true,
      maxBatcherFee: BATCHER_FEE,
    });
    expect(serialiseHex(datum!)).toBe(serialiseHex(expected));
  });

  it("refuses a swap the treasury cannot pay, and any network but preprod", () => {
    expect(() => prepareSwap({ ...args, amountIn: 500_000_000n })).toThrow(PaymentError);
    expect(() => prepareSwap({ ...args, networkId: 1 })).toThrow(SwapError);
  });
});
