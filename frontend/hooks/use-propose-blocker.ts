"use client";

// Whether this user may propose an outflow from a treasury, asked in one place: the header's
// "New payment", the empty pending list, the settings tab and the focused flows give the same
// answer for the same reason.

import type { TreasuryAccount } from "@khoom/model";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { useSession } from "@/hooks/api/use-auth-api";
import { PROPOSE_BLOCKER_SENTENCE, proposeBlocker } from "@/lib/treasury";

export function useProposeBlocker(account: Pick<TreasuryAccount, "status" | "settings">) {
  const organization = useActiveOrganization();
  const { data: session } = useSession();
  const blocker = proposeBlocker({
    isAdmin: organization.roles.isAdmin,
    account,
    wallets: session?.wallets,
  });
  return { blocker, reason: blocker ? PROPOSE_BLOCKER_SENTENCE[blocker] : null };
}
