// The live quote of a swap (spec/swap.md, "The live quote"): what the Minswap pool pays now for
// an amount, while the proposer types it. Read-only; the review prices the swap again.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { SwapQuote, SwapQuoteQuery } from "@khoom/model";
import type { FeeConfig } from "../payroll/fee.ts";
import { liveSwapQuote } from "../transactions/swaps.ts";

export const swapRoutes: FastifyPluginAsyncTypebox<{ fee?: FeeConfig | null }> = async (
  app,
  opts,
) => {
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/swaps/quote",
    { schema: { querystring: SwapQuoteQuery, response: { 200: SwapQuote } } },
    async (request) => liveSwapQuote(app.requireChain(), request.query, opts.fee ?? null),
  );
};
