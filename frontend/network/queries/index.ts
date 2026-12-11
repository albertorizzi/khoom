import { accountQueries } from "./accounts";
import { authQueries } from "./auth";
import { healthQueries } from "./health";
import { invitationQueries } from "./invitations";
import { organizationQueries } from "./organizations";
import { transactionQueries } from "./transactions";

/** Query keys and functions, grouped like `client`: `queries.health.get()`. */
export const queries = {
  accounts: accountQueries,
  auth: authQueries,
  health: healthQueries,
  invitations: invitationQueries,
  organizations: organizationQueries,
  transactions: transactionQueries,
};
