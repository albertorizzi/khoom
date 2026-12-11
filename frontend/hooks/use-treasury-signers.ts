"use client";

// Who could sign a new treasury today, and whether this user may create one. The list page's
// empty state and the wizard ask the same question and must give the same answer, so it is
// asked here once.

import type { OrganizationSummary } from "@khoom/model";
import { useMemo } from "react";
import { useSession } from "@/hooks/api/use-auth-api";
import { useMembers, useOrganizationInvitations } from "@/hooks/api/use-organizations-api";
import { createBlocker, eligibleSigners, pendingSignerInvitations } from "@/lib/treasury";

export function useTreasurySigners(organization: OrganizationSummary) {
  const admin = organization.roles.isAdmin;
  const { data: session } = useSession();
  const members = useMembers(organization.id);
  // Invitations are an admin's to read: a plain member would get a 403.
  const invitations = useOrganizationInvitations(organization.id, { enabled: admin });

  const signers = useMemo(
    () => eligibleSigners(members.data ?? [], session?.userId),
    [members.data, session?.userId],
  );
  const pending = useMemo(
    () => pendingSignerInvitations(invitations.data ?? []),
    [invitations.data],
  );

  return {
    signers,
    me: signers.find((one) => one.isMe),
    /** Signer invitations not accepted yet; always empty for a non-admin, who cannot read them. */
    pending,
    /** Why creation is not possible, or null. Null while the members are loading, too. */
    blocker: members.isPending ? null : createBlocker({ isAdmin: admin, signers }),
    isPending: members.isPending,
    error: members.error,
    session,
    refresh: () => Promise.all([members.refetch(), invitations.refetch()]),
  };
}
