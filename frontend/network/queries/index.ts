import { accountQueries } from "./accounts";
import { authQueries } from "./auth";
import { claimQueries } from "./claims";
import { healthQueries } from "./health";
import { invitationQueries } from "./invitations";
import { organizationQueries } from "./organizations";
import { payrollQueries } from "./payrolls";
import { transactionQueries } from "./transactions";

/** Query keys and functions, grouped like `client`: `queries.health.get()`. */
export const queries = {
  accounts: accountQueries,
  auth: authQueries,
  claims: claimQueries,
  health: healthQueries,
  invitations: invitationQueries,
  organizations: organizationQueries,
  payrolls: payrollQueries,
  transactions: transactionQueries,
};
