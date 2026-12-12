"use client";

// Organizations, members and the invitations an admin sends (PRD R2). Thin hooks over
// `network/queries/organizations.ts`; a mutation invalidates roots, never single keys.

import type { CreateInvitation, CreateOrganization, UpdateMember } from "@khoom/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { rememberOrganization } from "@/lib/active-org";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/** The organizations this user belongs to, with their roles in each. */
export const useOrganizations = () => useQuery(queries.organizations.list());

/** One organization. `enabled` is false while the id is not known yet. */
export const useOrganization = (organizationId: string | undefined) =>
  useQuery({
    ...queries.organizations.get(organizationId ?? ""),
    enabled: Boolean(organizationId),
  });

export const useMembers = (organizationId: string | undefined) =>
  useQuery({
    ...queries.organizations.members(organizationId ?? ""),
    enabled: Boolean(organizationId),
  });

/**
 * The organization's invitations. Admins only: a plain member would get 403, so the caller
 * passes `enabled: roles.isAdmin` rather than asking and swallowing the failure.
 */
export const useOrganizationInvitations = (
  organizationId: string | undefined,
  { enabled = true }: { enabled?: boolean } = {},
) =>
  useQuery({
    ...queries.organizations.invitations(organizationId ?? ""),
    enabled: enabled && Boolean(organizationId),
  });

export function useCreateOrganization() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateOrganization) => client.organizations.create(body),
    onSuccess: async (organization) => {
      // The answer is the organization: seed its key so the redirect lands on a warm page.
      queryClient.setQueryData(queries.organizations.get(organization.id).queryKey, organization);
      rememberOrganization(organization.id);
      await queryClient.invalidateQueries({ queryKey: queries.organizations.all });
    },
  });
}

export function useInvite(organizationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateInvitation) => client.organizations.invite(organizationId, body),
    // The form shows the refusal next to the field it concerns (wrong network, script
    // address, salary): no toast on top of it.
    meta: { silent: true },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queries.organizations.invitations(organizationId).queryKey,
      }),
  });
}

export function useRevokeInvitation(organizationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (invitationId: string) => client.organizations.revoke(organizationId, invitationId),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queries.organizations.invitations(organizationId).queryKey,
      }),
  });
}

export function useReplaceInvitation(organizationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ invitationId, body }: { invitationId: string; body: CreateInvitation }) =>
      client.organizations.replaceInvitation(organizationId, invitationId, body),
    meta: { silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queries.organizations.all }),
  });
}

/**
 * An admin changes a member's roles, profile or salary. The dialog shows any refusal.
 * Funded months keep the salary they were funded with; only the next run reads the new one.
 */
export function useUpdateMember(organizationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ memberId, body }: { memberId: string; body: UpdateMember }) =>
      client.organizations.updateMember(organizationId, memberId, body),
    meta: { silent: true },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.organizations.all }),
        queryClient.invalidateQueries({ queryKey: queries.payrolls.all }),
        queryClient.invalidateQueries({ queryKey: queries.accounts.all }),
        queryClient.invalidateQueries({ queryKey: queries.transactions.all }),
      ]);
    },
  });
}

export const useOrganizationOverview = (organizationId: string) =>
  useQuery(queries.organizations.overview(organizationId));
