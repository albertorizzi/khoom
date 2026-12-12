import { accountsApi } from "./api/accounts";
import { assetsApi } from "./api/assets";
import { authApi } from "./api/auth";
import { claimsApi } from "./api/claims";
import { dropsApi } from "./api/drops";
import { healthApi } from "./api/health";
import { invitationsApi } from "./api/invitations";
import { organizationsApi } from "./api/organizations";
import { payrollsApi } from "./api/payrolls";
import { swapsApi } from "./api/swaps";
import { transactionsApi } from "./api/transactions";

/** Every API call, grouped by domain: `client.health.get()`. A new domain is one line here. */
export const client = {
  accounts: accountsApi,
  assets: assetsApi,
  auth: authApi,
  claims: claimsApi,
  drops: dropsApi,
  health: healthApi,
  invitations: invitationsApi,
  organizations: organizationsApi,
  payrolls: payrollsApi,
  swaps: swapsApi,
  transactions: transactionsApi,
};
