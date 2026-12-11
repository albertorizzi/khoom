"use client";

// Treasuries (`smart_account`s). Thin hooks over `network/queries/accounts.ts`; a mutation
// invalidates roots, never single keys.

import type { CreateAccount, PreviewAccount, UpdateAccount } from "@khoom/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/** The organization's treasuries. `enabled` is false while the id is not known yet. */
export const useAccounts = (organizationId: string | undefined) =>
  useQuery({
    ...queries.accounts.list(organizationId ?? ""),
    enabled: Boolean(organizationId),
  });

/** How often a treasury being created is read again, to see it turn active. */
const CREATION_POLL_MS = 5_000;

/**
 * One treasury. With `follow`, it is read again while it is `creating`, so a page that waits
 * for the creation sees it turn active without its transaction id.
 */
export const useAccount = (accountId: string | undefined, { follow = false } = {}) =>
  useQuery({
    ...queries.accounts.get(accountId ?? ""),
    enabled: Boolean(accountId),
    refetchInterval: follow
      ? (query) => (query.state.data?.status === "creating" ? CREATION_POLL_MS : false)
      : false,
  });

export const useAccountBalance = (accountId: string | undefined) =>
  useQuery({ ...queries.accounts.balance(accountId ?? ""), enabled: Boolean(accountId) });

/**
 * Previews a creation: the signers in on-chain order and the cost. Nothing is stored. Silent:
 * the wizard shows the refusal on the step that caused it.
 */
export const useAccountPreview = (organizationId: string) =>
  useMutation({
    mutationFn: (body: PreviewAccount) => client.accounts.preview(organizationId, body),
    meta: { silent: true },
  });

/**
 * Creates a treasury. The answer holds the unsigned transaction to sign. The organization
 * summary carries `treasuryCount` (the checklist and the sidebar read it), so both roots go.
 * Silent: the wizard shows the refusal next to the button.
 */
export function useCreateAccount(organizationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateAccount) => client.accounts.create(organizationId, body),
    meta: { silent: true },
    onSuccess: async ({ account }) => {
      queryClient.setQueryData(queries.accounts.get(account.id).queryKey, account);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.accounts.all }),
        queryClient.invalidateQueries({ queryKey: queries.organizations.all }),
      ]);
    },
  });
}

export function useRenameAccount(accountId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: UpdateAccount) => client.accounts.rename(accountId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queries.accounts.all }),
  });
}

export function useDeleteAccountDraft(accountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.accounts.deleteDraft(accountId),
    meta: { silent: true },
    onSuccess: async () => {
      queryClient.removeQueries({
        queryKey: queries.accounts.get(accountId).queryKey,
        type: "inactive",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.accounts.all, refetchType: "none" }),
        queryClient.invalidateQueries({ queryKey: queries.organizations.all }),
        queryClient.invalidateQueries({ queryKey: queries.transactions.all, refetchType: "none" }),
      ]);
    },
  });
}
