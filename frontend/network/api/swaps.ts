import type { SwapQuote, SwapQuoteQuery } from "@khoom/model";
import { http } from "../http";

const BASE = "/api/swaps";

// Minswap swaps (backend/src/routes/swaps.ts).
export const swapsApi = {
  /** What the pool pays now for an amount. Builds and stores nothing. */
  quote: (query: SwapQuoteQuery, signal?: AbortSignal) =>
    http.get<SwapQuote>(`${BASE}/quote`, { params: query, signal }),
};
