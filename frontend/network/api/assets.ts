import type { AssetInfo } from "@khoom/model";
import { http } from "../http";

const BASE = "/api/assets";

// How an asset's amounts are written (backend/src/routes/assets.ts).
export const assetsApi = {
  /** Its decimals, from its CIP-68 datum or the token registry; 0 when nobody says. */
  info: (unit: string, signal?: AbortSignal) =>
    http.get<AssetInfo>(`${BASE}/${encodeURIComponent(unit)}`, { signal }),
};
