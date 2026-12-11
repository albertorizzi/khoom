"use client";

// An employee's salaries and the claim of one. Thin hooks over `network/queries/claims.ts`; the
// claim is then signed, withdrawn and followed with the transaction hooks
// (`use-transactions-api.ts`), which read this list again when a claim moves.

import type { CreateClaim } from "@khoom/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/** The caller's salaries in every organization. The page shows its own error. */
export const useMyClaims = () => useQuery({ ...queries.claims.mine(), meta: { silent: true } });

/**
 * Builds the caller's claim of one payroll for the wallet that pays. Silent and never retried:
 * the claim panel shows the refusal, and `CLAIM_IN_FLIGHT` is retried by the panel itself,
 * once, when the other claim's window ends.
 */
export function useCreateClaim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ payrollId, body }: { payrollId: string; body: CreateClaim }) =>
      client.claims.create(payrollId, body),
    meta: { silent: true },
    onSuccess: async (detail) => {
      queryClient.setQueryData(queries.transactions.detail(detail.id).queryKey, detail);
      await queryClient.invalidateQueries({ queryKey: queries.claims.all });
    },
  });
}
