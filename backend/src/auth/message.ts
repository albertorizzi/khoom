// The text a wallet signs, built in one place: the dApp never composes it, so what is signed
// is always what the API handed out (PRD R1). The same builder writes the acceptance text of
// an invitation (R2), with another purpose.

import { randomBytes } from "node:crypto";
import type { Chain, InvitedRoles } from "@khoom/model";

/** How long a challenge is good for (PRD R1: five minutes). */
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** The chain's name as a person reads it, for the message itself. */
const CHAIN_LABEL: Record<Chain, string> = {
  cardano: "Cardano",
  ethereum: "Ethereum",
  bitcoin: "Bitcoin",
};

export function newNonce(): string {
  return randomBytes(16).toString("hex");
}

/**
 * Human-readable, one field per line, so a signer can read in their wallet what they are
 * about to sign. It names the domain and the address, so a signature collected by another
 * site, or for another wallet, is of no use here.
 */
export function signInMessage({
  domain,
  chain,
  address,
  nonce,
  issuedAt,
  expiresAt,
}: {
  domain: string;
  chain: Chain;
  address: string;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
}): string {
  return [
    `${domain} wants you to sign in with your ${CHAIN_LABEL[chain]} wallet.`,
    "",
    "This signature proves you hold the key. It authorises no transaction and costs no fee.",
    "",
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Issued at: ${issuedAt.toISOString()}`,
    `Expires at: ${expiresAt.toISOString()}`,
  ].join("\n");
}

/** The roles of an invitation, as a sentence reads them. */
function rolesText({ isAdmin, isSigner, isEmployee }: InvitedRoles): string {
  const roles = [isAdmin && "an admin", isSigner && "a signer", isEmployee && "an employee"].filter(
    Boolean,
  );
  return roles.join(" and ");
}

/**
 * What a signer signs to accept an invitation (PRD R2). It names the organization, the role
 * and the invitation, which is good once: accepting closes it, so the signature cannot be
 * replayed. Built from the invitation alone, so the API need not store it.
 */
export function invitationMessage({
  domain,
  organizationName,
  invitationId,
  chain,
  address,
  roles,
}: {
  domain: string;
  organizationName: string;
  invitationId: string;
  chain: Chain;
  address: string;
  roles: InvitedRoles;
}): string {
  const signer = roles.isSigner
    ? "Your key becomes one of the treasury's signers: no spend leaves it without enough of them."
    : roles.isEmployee
      ? "You will be paid at this address."
      : "You can manage the organization and invite members.";
  return [
    `${domain} invites you to join ${organizationName} as ${rolesText(roles)}.`,
    "",
    `Signing accepts the invitation with your ${CHAIN_LABEL[chain]} wallet. ${signer}`,
    "It authorises no transaction and costs no fee.",
    "",
    `Address: ${address}`,
    `Invitation: ${invitationId}`,
  ].join("\n");
}
