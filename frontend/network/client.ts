import { authApi } from "./api/auth";
import { healthApi } from "./api/health";
import { invitationsApi } from "./api/invitations";
import { organizationsApi } from "./api/organizations";

/** Every API call, grouped by domain: `client.health.get()`. A new domain is one line here. */
export const client = {
  auth: authApi,
  health: healthApi,
  invitations: invitationsApi,
  organizations: organizationsApi,
};
