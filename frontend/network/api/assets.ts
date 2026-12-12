import type { AssetInfo, FeeUnits } from "@khoom/model";
import { http } from "../http";

const BASE = "/api/assets";

// How an asset's amounts are written (backend/src/routes/assets.ts).
export const assetsApi = {
  /** Its decimals, from its CIP-68 datum or the token registry; 0 when nobody says. */
  info: (unit: string, signal?: AbortSignal) =>
    http.get<AssetInfo>(`${BASE}/${encodeURIComponent(unit)}`, { signal }),
  /** The assets the Khoom fee of a run or a drop can be paid in, ADA first; empty without a fee. */
  feeUnits: (signal?: AbortSignal) => http.get<FeeUnits>("/api/fee-units", { signal }),
};
