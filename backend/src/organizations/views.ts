// Database rows → the shapes of @khoom/model. Storage stays flat; the API nests.
import type {
  Chain,
  Invitation,
  InvitationPreview,
  Member,
  OrganizationSummary,
  Salary,
} from "@khoom/model";
import { invitationMessage } from "../auth/message.ts";
import type { invitations, members, organizations } from "../db/schema.ts";

type OrganizationRow = typeof organizations.$inferSelect;
type MemberRow = typeof members.$inferSelect;
type InvitationRow = typeof invitations.$inferSelect;

function salaryOf(row: {
  salaryUnit: string | null;
  salaryQuantity: string | null;
}): Salary | null {
  return row.salaryUnit && row.salaryQuantity
    ? { unit: row.salaryUnit, quantity: row.salaryQuantity }
    : null;
}

export function toSummary(
  organization: OrganizationRow,
  member: MemberRow,
  treasuryCount: number,
): OrganizationSummary {
  return {
    id: organization.id,
    name: organization.name,
    treasuryCount,
    createdAt: organization.createdAt.toISOString(),
    roles: { isAdmin: member.isAdmin, isSigner: member.isSigner, isEmployee: member.isEmployee },
  };
}

/** `showSalary` is false when the reader is neither an admin nor the member themself. */
export function toMember(row: MemberRow, { showSalary = true } = {}): Member {
  return {
    id: row.id,
    organizationId: row.organizationId,
    userId: row.userId,
    displayName: row.displayName,
    roles: { isAdmin: row.isAdmin, isSigner: row.isSigner, isEmployee: row.isEmployee },
    signer:
      row.signerType && row.signerKey
        ? { chain: row.signerType as Chain, key: row.signerKey }
        : null,
    payoutAddress: row.payoutAddress,
    salary: showSalary ? salaryOf(row) : null,
    twitter: row.twitter,
    discord: row.discord,
    createdAt: row.createdAt.toISOString(),
  };
}

export function acceptMessage(
  row: InvitationRow,
  organizationName: string,
  domain: string,
): string {
  return invitationMessage({
    domain,
    organizationName,
    invitationId: row.id,
    chain: row.chain,
    address: row.address,
    roles: { isAdmin: row.isAdmin, isSigner: row.isSigner, isEmployee: row.isEmployee },
  });
}

export function toInvitation(
  row: InvitationRow,
  organizationName: string,
  domain: string,
): Invitation {
  return {
    id: row.id,
    organizationId: row.organizationId,
    organizationName,
    chain: row.chain,
    address: row.address,
    roles: { isAdmin: row.isAdmin, isSigner: row.isSigner, isEmployee: row.isEmployee },
    displayName: row.displayName,
    twitter: row.twitter,
    discord: row.discord,
    salary: salaryOf(row),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    acceptMessage: acceptMessage(row, organizationName, domain),
  };
}

export function toPreview(row: InvitationRow, organizationName: string): InvitationPreview {
  return {
    id: row.id,
    organizationName,
    chain: row.chain,
    address: row.address,
    roles: { isAdmin: row.isAdmin, isSigner: row.isSigner, isEmployee: row.isEmployee },
    displayName: row.displayName,
    status: row.status,
  };
}
