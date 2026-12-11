import { accountsApi } from "./api/accounts";
import { authApi } from "./api/auth";
import { claimsApi } from "./api/claims";
import { healthApi } from "./api/health";
import { invitationsApi } from "./api/invitations";
import { organizationsApi } from "./api/organizations";
import { payrollsApi } from "./api/payrolls";
import { transactionsApi } from "./api/transactions";

/** Every API call, grouped by domain: `client.health.get()`. A new domain is one line here. */
export const client = {
  accounts: accountsApi,
  auth: authApi,
  claims: claimsApi,
  health: healthApi,
  invitations: invitationsApi,
  organizations: organizationsApi,
  payrolls: payrollsApi,
  transactions: transactionsApi,
};
