import { authQueries } from "./auth";
import { healthQueries } from "./health";
import { invitationQueries } from "./invitations";
import { organizationQueries } from "./organizations";

/** Query keys and functions, grouped like `client`: `queries.health.get()`. */
export const queries = {
  auth: authQueries,
  health: healthQueries,
  invitations: invitationQueries,
  organizations: organizationQueries,
};
