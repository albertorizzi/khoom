// How an asset's amounts are written (`chain/assets.ts`): the screens format and read amounts
// with it. Amounts in the API stay in base units; only the people typing and reading them need
// the decimals.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { AssetInfo, AssetUnit, FeeUnits } from "@khoom/model";
import { Type } from "typebox";
import { resolveAssetInfo } from "../chain/assets.ts";
import { chainGuard } from "../chain/errors.ts";
import { type FeeConfig, feeUnits } from "../payroll/fee.ts";

const AssetParams = Type.Object({ unit: AssetUnit });

export const assetRoutes: FastifyPluginAsyncTypebox<{ fee: FeeConfig | null }> = async (
  app,
  opts,
) => {
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/assets/:unit",
    { schema: { params: AssetParams, response: { 200: AssetInfo } } },
    async (request) => {
      const chain = app.requireChain();
      return chainGuard(() =>
        resolveAssetInfo(chain, opts.fee?.usdTokens ?? {}, request.params.unit),
      );
    },
  );

  // The assets a payroll run or a drop can pay the Khoom fee in (`payroll/fee.ts`).
  app.get("/api/fee-units", { schema: { response: { 200: FeeUnits } } }, async () => ({
    units: feeUnits(opts.fee),
  }));
};
