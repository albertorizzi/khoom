import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Health, type Network } from "@khoom/model";

export const healthRoutes: FastifyPluginAsyncTypebox<{ network: Network }> = async (app, opts) => {
  app.get("/api/health", { schema: { response: { 200: Health } } }, async () => ({
    ok: true,
    network: opts.network,
  }));
};
