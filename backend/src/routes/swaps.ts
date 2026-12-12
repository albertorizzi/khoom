// The live quote of a swap (spec/swap.md, "The live quote"): what the Minswap pool pays now for
// an amount, while the proposer types it. Read-only; the review prices the swap again.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { SwapQuote, SwapQuoteQuery } from "@khoom/model";
import { liveSwapQuote } from "../transactions/swaps.ts";

export const swapRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/swaps/quote",
    { schema: { querystring: SwapQuoteQuery, response: { 200: SwapQuote } } },
    async (request) => liveSwapQuote(app.requireChain(), request.query),
  );
};
