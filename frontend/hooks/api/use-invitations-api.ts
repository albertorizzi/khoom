"use client";

// The invitee's side of an invitation (PRD R2).
//
// Accepting is where the dApp first needs a **particular** key rather than any wallet: a
// signer's acceptance signature is what puts their key into the treasury's M-of-N, so the
// hook refuses to send anything until the right wallet has signed. `useSigningWallet` holds
// that part; here it is only sequenced.

import type { Invitation } from "@khoom/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { SignedProof } from "@/lib/wallets";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/** The share link's view. Needs no session; `null` means there is no such invitation. */
export const useInvitationPreview = (invitationId: string) =>
  useQuery(queries.invitations.preview(invitationId));

/**
 * The invitations waiting for the wallets this user has proved. This query is the authority
 * on whether an invitation is theirs: Cardano matches on the payment key hash, which the
 * browser cannot derive, so nothing here compares addresses.
 */
export const useMyInvitations = () => useQuery(queries.invitations.mine());

/** The one from `/invite/<id>` that this user can actually take, if any. */
export function useMyInvitation(invitationId: string) {
  const query = useMyInvitations();
  return {
    ...query,
    invitation: query.data?.find((one) => one.id === invitationId) ?? null,
  };
}

/** Where an acceptance is, so the screen says which wallet step it waits on. */
export type AcceptPhase = "signing" | "accepting";

export const ACCEPT_MESSAGE: Record<AcceptPhase, (wallet: string) => string> = {
  signing: (wallet) =>
    `Sign the invitation in ${wallet}. It authorises no transaction and costs no fee.`,
  accepting: () => "Joining the organization…",
};

/**
 * Accepts an invitation, becoming a member. A signer signs `acceptMessage` first — the text
 * exactly as the API handed it over, never one composed here — with `sign`, which the caller
 * takes from `useSigningWallet`. An employee needs no signature.
 *
 * Both roots are invalidated: a new membership changes the organization list *and* empties
 * the inbox.
 */
export function useAcceptInvitation({ sign }: { sign: (message: string) => Promise<SignedProof> }) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<AcceptPhase | null>(null);

  const mutation = useMutation({
    mutationFn: async (invitation: Invitation) => {
      let proof: SignedProof | undefined;
      if (invitation.roles.isSigner) {
        setPhase("signing");
        proof = await sign(invitation.acceptMessage);
      }
      setPhase("accepting");
      return client.invitations.accept(invitation.id, proof);
    },
    onSettled: () => setPhase(null),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.organizations.all }),
        queryClient.invalidateQueries({ queryKey: queries.invitations.all }),
      ]);
    },
  });

  return { ...mutation, phase };
}

export function useDeclineInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (invitationId: string) => client.invitations.decline(invitationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queries.invitations.all }),
  });
}
