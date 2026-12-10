import type { Health } from "@khoom/model";
import { http } from "../http";

const BASE = "/api/health";

// Liveness of the API (backend/src/routes/health.ts). Needs no session.
export const healthApi = {
  /** Whether the API answers, and which Cardano network it serves. */
  get: (signal?: AbortSignal) => http.get<Health>(BASE, { signal }),
};
