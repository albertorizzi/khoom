// How many decimals a native token is written with, read from the chain's indexer instead of a
// list kept here. Two sources, in this order:
//
//   1. CIP-68: a fungible token (label 333) has a reference NFT (label 100) whose inline datum
//      holds `decimals`. On chain, so it is the token's own word. Blockfrost serves it parsed as
//      `onchain_metadata`, with `onchain_metadata_standard` "CIP68v1" (or later).
//   2. CIP-26: the Cardano Token Registry, off chain, for tokens minted before CIP-68. Blockfrost
//      serves it as `metadata`.
//
// A token with neither has no decimals anyone can vouch for: 0, so it is shown and typed in
// base units, as counted on chain. ADA is not a token: 6, without asking.

import type { AssetInfo } from "@khoom/model";

/** The most decimals an amount is shown with: more is not a token anyone meant. */
const MAX_DECIMALS = 19;

/** A decimals value as the indexer sends it (a number, or a string from the registry). */
function decimalsOf(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_DECIMALS ? n : null;
}

const tickerOf = (value: unknown) =>
  typeof value === "string" && value.trim() && value.length <= 32 ? value.trim() : null;

/**
 * What Blockfrost's `GET /assets/{unit}` says of a token's decimals and ticker. Only a CIP-68
 * reference datum counts on chain: a CIP-25 NFT's metadata may carry any key, and is no
 * statement about a fungible token's unit.
 */
export function assetInfoFromIndexer(unit: string, answer: unknown): AssetInfo {
  const record = (answer ?? {}) as {
    onchain_metadata?: Record<string, unknown> | null;
    onchain_metadata_standard?: unknown;
    metadata?: Record<string, unknown> | null;
  };
  const cip68 =
    typeof record.onchain_metadata_standard === "string" &&
    /^CIP68/i.test(record.onchain_metadata_standard)
      ? (record.onchain_metadata ?? null)
      : null;
  const registry = record.metadata ?? null;
  const onChain = decimalsOf(cip68?.decimals);
  const offChain = decimalsOf(registry?.decimals);
  return {
    unit,
    decimals: onChain ?? offChain ?? 0,
    ticker: tickerOf(cip68?.ticker) ?? tickerOf(registry?.ticker),
    source: onChain !== null ? "cip68" : offChain !== null ? "registry" : "none",
  };
}

export const LOVELACE_INFO: AssetInfo = {
  unit: "lovelace",
  decimals: 6,
  ticker: "ADA",
  source: "ada",
};

/**
 * An asset's info, with the operator's word as the last resort: a token the chain says nothing
 * about takes the decimals `KHOOM_FEE_TOKENS` gives it (`registry` as its source: a list kept
 * off chain), so the fee, the drop's CSV and the screens all read it the same way.
 */
export async function resolveAssetInfo(
  chain: { assetInfo(unit: string): Promise<AssetInfo> },
  configured: Readonly<Record<string, number>>,
  unit: string,
): Promise<AssetInfo> {
  const info = await chain.assetInfo(unit);
  const fallback = configured[unit];
  return info.source === "none" && fallback !== undefined
    ? { ...info, decimals: fallback, source: "registry" }
    : info;
}
