// Minswap V2 swaps (spec/swap.md): finding a pair's pool on the chain, and the live quote the
// swap form shows while the amount is typed. The review prices the order from the same pool,
// found the same way, with the same formula (`quoteSwap`).

import type { SwapQuote, SwapQuoteQuery } from "@khoom/model";
import {
  findAdaPool,
  lpAssetName,
  type MinswapPool,
  type MinswapV2Config,
  minswapV2,
  quoteSwap,
  SwapError,
} from "@khoom/off-chain";
import { chainGuard } from "../chain/errors.ts";
import { type Chain, isNotFound } from "../chain/provider.ts";
import { apiError } from "../errors.ts";

/** A `SwapError` as the API answers it; anything else is thrown on. */
export function swapApiError(error: unknown): never {
  if (error instanceof SwapError) {
    const status = error.code === "NO_POOL" || error.code === "SWAP_TOO_SMALL" ? 422 : 400;
    throw apiError(status, error.code, error.message);
  }
  throw error;
}

/**
 * The pool of a swap between ADA and one token, read from the chain. Throws `INVALID_SWAP` for
 * any other pair, `SWAP_UNAVAILABLE` off preprod and `NO_POOL` when Minswap has none.
 */
export async function findSwapPool(
  chain: Chain,
  unitIn: string,
  unitOut: string,
): Promise<{ pool: MinswapPool; config: MinswapV2Config }> {
  if (unitIn === unitOut || (unitIn !== "lovelace" && unitOut !== "lovelace")) {
    throw apiError(400, "INVALID_SWAP", "A swap is between ADA and one token.");
  }
  const token = unitIn === "lovelace" ? unitOut : unitIn;
  let config: MinswapV2Config;
  try {
    config = minswapV2(chain.networkId);
  } catch (error) {
    return swapApiError(error);
  }
  // A pair has one pool, holding the pair's LP token: one indexer query finds it.
  const lp = config.lpPolicyId + lpAssetName("lovelace", token);
  const poolUtxos = await chainGuard(async () => {
    try {
      return await chain.utxosAt(config.poolAddress, lp);
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
  });
  const pool = findAdaPool(poolUtxos, token, config);
  if (!pool) {
    throw apiError(422, "NO_POOL", "Minswap has no pool for this token against ADA.");
  }
  return { pool, config };
}

/** What the pool pays now (spec/swap.md, "The live quote"). Nothing is built or stored. */
export async function liveSwapQuote(chain: Chain, query: SwapQuoteQuery): Promise<SwapQuote> {
  const { pool } = await findSwapPool(chain, query.unitIn, query.unitOut);
  let quote: ReturnType<typeof quoteSwap>;
  try {
    quote = quoteSwap(pool, query.unitIn, BigInt(query.amountIn), query.slippageBps);
  } catch (error) {
    return swapApiError(error);
  }
  return {
    pool: pool.ref,
    unitIn: quote.unitIn,
    unitOut: quote.unitOut,
    amountIn: quote.amountIn.toString(),
    expectedOut: quote.expectedOut.toString(),
    minimumReceive: quote.minimumReceive.toString(),
    slippageBps: quote.slippageBps,
    poolFeeBps: Number(quote.feeNumerator),
    priceImpactBps: quote.priceImpactBps,
    quotedAt: new Date().toISOString(),
  };
}
