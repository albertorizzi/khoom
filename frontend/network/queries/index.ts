import { authQueries } from "./auth";
import { healthQueries } from "./health";

/** Query keys and functions, grouped like `client`: `queries.health.get()`. */
export const queries = {
  auth: authQueries,
  health: healthQueries,
};
