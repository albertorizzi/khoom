import type { SwapQuoteQuery } from "@khoom/model";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { queries } from "@/network/queries";

/**
 * The live quote of a swap (spec/swap.md, "The live quote"), or nothing while `query` is null
 * (no amount yet). The last quote stays on screen while the next one is asked; the form shows a
 * failure itself, under the amount.
 */
export function useSwapQuote(query: SwapQuoteQuery | null) {
  return useQuery({
    ...queries.swaps.quote(
      query ?? { unitIn: "lovelace", unitOut: "lovelace", amountIn: "0", slippageBps: 1 },
    ),
    enabled: query !== null,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  });
}
