import { healthApi } from "./api/health";

/** Every API call, grouped by domain: `client.health.get()`. A new domain is one line here. */
export const client = {
  health: healthApi,
};
