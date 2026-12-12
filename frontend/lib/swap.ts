// Swaps from the treasury on Minswap DEX V2 (spec/swap.md): which tokens the form offers, the
// slippage choices, and how a quote reads. Pure, so it is tested without a page.

import { TUSDM_PREPROD } from "@/lib/assets";
import { CARDANO_NETWORK, type CardanoNetwork } from "@/lib/network";
import type { TreasuryPath } from "@/lib/treasury";

/**
 * The tokens a treasury can swap with ADA, per network: those with a Minswap V2 pool against ADA
 * that Khoom offers. The API takes any token with a pool; the form offers these.
 */
export const SWAP_TOKENS: Record<CardanoNetwork, readonly string[]> = {
  preprod: [TUSDM_PREPROD],
  preview: [],
  mainnet: [],
};

export const swapTokens = (network: CardanoNetwork = CARDANO_NETWORK) => SWAP_TOKENS[network];

/** Slippage choices, in basis points: 0.5%, 1%, 3%. */
export const SLIPPAGE_CHOICES = [50, 100, 300] as const;
export const DEFAULT_SLIPPAGE = 100;

/** Basis points as a person reads them: 50 → "0.5%", 100 → "1%", 7 → "0.07%". */
export function percent(bps: number): string {
  const value = bps / 100;
  return `${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value)}%`;
}

/**
 * The ADA every Minswap order carries besides the amount swapped: a 2 ADA batcher fee and a
 * 2 ADA deposit (spec/swap.md, "The order output").
 */
export const ORDER_ADA = 4_000_000n;

/**
 * What the form's Half and Max put in the amount, in the smallest unit: a share of what the
 * treasury has available of `unitIn`. Swapping ADA keeps the order's own 4 ADA aside, since they
 * leave the treasury too. Null when nothing is left to swap.
 */
export function swapShare(unitIn: string, available: bigint, share: "half" | "max"): bigint | null {
  const spendable = unitIn === "lovelace" ? available - ORDER_ADA : available;
  const amount = share === "half" ? spendable / 2n : spendable;
  return amount > 0n ? amount : null;
}

/** The swap form of a treasury. */
export const newSwapHref = (path: TreasuryPath) =>
  `/o/${path.organizationId}/treasury/${path.accountId}/swap`;
