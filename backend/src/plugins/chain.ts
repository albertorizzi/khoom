// How routes reach the chain: `app.chain` is the one `Chain` of the process, or null when no
// provider is configured; `app.requireChain()` is what a route calls, and it answers 503
// CHAIN_NOT_CONFIGURED instead of crashing when there is none.
import type { FastifyInstance } from "fastify";
import { ChainError } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";

declare module "fastify" {
  interface FastifyInstance {
    chain: Chain | null;
    requireChain: () => Chain;
  }
}

export function registerChain(app: FastifyInstance, chain: Chain | null) {
  app.decorate("chain", chain);
  app.decorate("requireChain", () => {
    if (!chain) {
      throw new ChainError(
        "CHAIN_NOT_CONFIGURED",
        "Chain access is not configured on this server.",
        { statusCode: 503 },
      );
    }
    return chain;
  });
}
