import { accountQueries } from "./accounts";
import { assetQueries } from "./assets";
import { authQueries } from "./auth";
import { claimQueries } from "./claims";
import { dropQueries } from "./drops";
import { healthQueries } from "./health";
import { invitationQueries } from "./invitations";
import { organizationQueries } from "./organizations";
import { payrollQueries } from "./payrolls";
import { swapQueries } from "./swaps";
import { transactionQueries } from "./transactions";

/** Query keys and functions, grouped like `client`: `queries.health.get()`. */
export const queries = {
  accounts: accountQueries,
  assets: assetQueries,
  auth: authQueries,
  claims: claimQueries,
  drops: dropQueries,
  health: healthQueries,
  invitations: invitationQueries,
  organizations: organizationQueries,
  payrolls: payrollQueries,
  swaps: swapQueries,
  transactions: transactionQueries,
};
