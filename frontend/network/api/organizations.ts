import type {
  CreateInvitation,
  CreateOrganization,
  Invitation,
  Member,
  OrganizationOverview,
  OrganizationSummary,
  UpdateMember,
} from "@khoom/model";
import { http } from "../http";

const BASE = "/api/organizations";

/**
 * Organizations, the people in them, and the invitations their admins send
 * (`backend/src/routes/organizations.ts`, PRD R2). Every call needs a session, and the API
 * resolves `:id` to the caller's own membership: a non-member gets 403 `NOT_A_MEMBER`
 * whether or not the organization exists, so an id tells an outsider nothing.
 */
export const organizationsApi = {
  overview: (organizationId: string, signal?: AbortSignal) =>
    http.get<OrganizationOverview>(`${BASE}/${organizationId}/overview`, { signal }),
  /** The organizations this user belongs to, each with the roles they have in it. */
  list: (signal?: AbortSignal) => http.get<OrganizationSummary[]>(BASE, { signal }),

  /** Creates one. The caller becomes its first admin, under `displayName`. */
  create: (body: CreateOrganization) => http.post<OrganizationSummary>(BASE, body),

  get: (organizationId: string, signal?: AbortSignal) =>
    http.get<OrganizationSummary>(`${BASE}/${organizationId}`, { signal }),

  /**
   * Everyone who has accepted. `salary` comes back null for a reader who is neither an admin
   * nor the member it concerns: the API decides that, not the UI.
   */
  members: (organizationId: string, signal?: AbortSignal) =>
    http.get<Member[]>(`${BASE}/${organizationId}/members`, { signal }),

  /**
   * Updates roles, profile or salary. Verified keys and payout addresses stay fixed. Admins only.
   */
  updateMember: (organizationId: string, memberId: string, body: UpdateMember) =>
    http.patch<Member>(`${BASE}/${organizationId}/members/${memberId}`, body),

  /** Every invitation of the organization, in every status. Admins only. */
  invitations: (organizationId: string, signal?: AbortSignal) =>
    http.get<Invitation[]>(`${BASE}/${organizationId}/invitations`, { signal }),

  /** Invites a wallet as signer, employee or both. Admins only. */
  invite: (organizationId: string, body: CreateInvitation) =>
    http.post<Invitation>(`${BASE}/${organizationId}/invitations`, body),

  /** Replaces a pending invitation and revokes its old link. */
  replaceInvitation: (organizationId: string, invitationId: string, body: CreateInvitation) =>
    http.patch<Invitation>(`${BASE}/${organizationId}/invitations/${invitationId}`, body),

  /** Withdraws an invitation that is still pending. Admins only. */
  revoke: (organizationId: string, invitationId: string) =>
    http.post<Invitation>(`${BASE}/${organizationId}/invitations/${invitationId}/revoke`),
};
