"use client";

// The pipeline every treasury transaction goes through. Thin hooks over
// `network/queries/transactions.ts`.

import type { AddWitness } from "@khoom/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/**
 * One transaction, polled while it is in flight. When a treasury creation confirms, the
 * treasuries and the organizations (their `treasuryCount`) are read again, once.
 */
export function useTransaction(transactionId: string | undefined) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...queries.transactions.get(transactionId ?? ""),
    enabled: Boolean(transactionId),
  });

  const { kind, status } = query.data ?? {};
  const settled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (kind !== "account_create" || status !== "confirmed" || settled.current === transactionId) {
      return;
    }
    settled.current = transactionId;
    void queryClient.invalidateQueries({ queryKey: queries.accounts.all });
    void queryClient.invalidateQueries({ queryKey: queries.organizations.all });
  }, [kind, status, transactionId, queryClient]);

  return query;
}

/**
 * Sends a signer's witness set. No retry: a second send is a 409. A 503 after the witness was
 * stored is not a loss either (`witnessWasKept`); the page reads the transaction again, so no
 * toast on top of it.
 */
export function useAddWitness(transactionId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: AddWitness) => client.transactions.addWitness(transactionId, body),
    meta: { silent: true },
    onSuccess: (transaction) => {
      queryClient.setQueryData(queries.transactions.get(transactionId).queryKey, transaction);
      return queryClient.invalidateQueries({
        queryKey: queries.transactions.get(transactionId).queryKey,
      });
    },
  });
}
