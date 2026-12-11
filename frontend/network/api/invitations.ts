import type { AcceptInvitation, Invitation, InvitationPreview, Member } from "@khoom/model";
import type { SignedProof as WalletProof } from "@/lib/wallets";
import { http } from "../http";
import { toApiProof } from "./chains";

const BASE = "/api/invitations";

/**
 * The invitee's side of an invitation (`backend/src/routes/invitations.ts`, PRD R2).
 *
 * An invitation belongs to a **wallet**, not to a person: whoever accepts it must be signed
 * in with that wallet, or have linked it. Which invitations are a given user's is the API's
 * answer alone — a Cardano invitation matches any address of the same payment key hash, and
 * the browser cannot derive that — so `mine()` is the authority, never a comparison here.
 */
export const invitationsApi = {
  /**
   * What the share link shows, signed in or not: enough to recognise the invitation, nothing
   * about pay, and not the text to sign. 404 when there is no such invitation, which is an
   * answer the page shows rather than a failure.
   */
  preview: (invitationId: string, signal?: AbortSignal) =>
    http.get<InvitationPreview>(`${BASE}/${invitationId}`, { signal }),

  /**
   * The pending invitations for the wallets this user has proved, with the `acceptMessage` a
   * signer signs. An invitation missing from here is one this user cannot take.
   */
  mine: (signal?: AbortSignal) => http.get<Invitation[]>(BASE, { signal }),

  /**
   * Accepts, and becomes a member. A signer must pass the signature over the invitation's
   * `acceptMessage`, made with the invited wallet: that is what puts the key into the M-of-N.
   * An employee passes nothing.
   */
  accept: (invitationId: string, proof?: WalletProof) => {
    const body: AcceptInvitation = proof ? { proof: toApiProof(proof) } : {};
    return http.post<Member>(`${BASE}/${invitationId}/accept`, body);
  },

  decline: (invitationId: string) => http.post<Invitation>(`${BASE}/${invitationId}/decline`),
};
