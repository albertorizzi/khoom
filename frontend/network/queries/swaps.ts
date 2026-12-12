import type { SwapQuoteQuery } from "@khoom/model";
import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";

// The root stays outside the object: inside it, TypeScript loses the literal types of the key.
const all = ["swaps"] as const;

/** How often a shown quote is read again: the pool moves with every swap anyone makes. */
export const QUOTE_REFRESH_MS = 20_000;

export const swapQueries = {
  all,
  /** The live quote of an amount, read again every 20 s while it is shown. */
  quote: (query: SwapQuoteQuery) =>
    queryOptions({
      queryKey: [
        ...all,
        "quote",
        query.unitIn,
        query.unitOut,
        query.amountIn,
        query.slippageBps,
      ] as const,
      queryFn: ({ signal }) => client.swaps.quote(query, signal),
      staleTime: QUOTE_REFRESH_MS,
      refetchInterval: QUOTE_REFRESH_MS,
    }),
};
