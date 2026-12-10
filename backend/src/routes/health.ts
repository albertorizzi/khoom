import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Network } from "@khoom/model";
import { Type } from "typebox";

export const healthRoutes: FastifyPluginAsyncTypebox<{ network: Network }> = async (app, opts) => {
  app.get(
    "/api/health",
    { schema: { response: { 200: Type.Object({ ok: Type.Boolean(), network: Network }) } } },
    async () => ({ ok: true, network: opts.network }),
  );
};
