"use client";

// Treasuries (`smart_account`s). Thin hooks over `network/queries/accounts.ts`; a mutation
// invalidates roots, never single keys.

import type { CreateAccount, UpdateAccount } from "@khoom/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/** The organization's treasuries. `enabled` is false while the id is not known yet. */
export const useAccounts = (organizationId: string | undefined) =>
  useQuery({
    ...queries.accounts.list(organizationId ?? ""),
    enabled: Boolean(organizationId),
  });

export const useAccount = (accountId: string | undefined) =>
  useQuery({ ...queries.accounts.get(accountId ?? ""), enabled: Boolean(accountId) });

export const useAccountBalance = (accountId: string | undefined) =>
  useQuery({ ...queries.accounts.balance(accountId ?? ""), enabled: Boolean(accountId) });

/** Previews a creation: the signers in on-chain order and the cost. Nothing is stored. */
export const useAccountPreview = (organizationId: string) =>
  useMutation({
    mutationFn: (body: Parameters<typeof client.accounts.preview>[1]) =>
      client.accounts.preview(organizationId, body),
  });

/**
 * Creates a treasury. The answer holds the unsigned transaction to sign. The organization
 * summary carries `treasuryCount` (the checklist and the sidebar read it), so both roots go.
 */
export function useCreateAccount(organizationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateAccount) => client.accounts.create(organizationId, body),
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
