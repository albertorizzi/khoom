"use client";

// An organization's reward drops, for its admins and signers. Thin hooks over
// `network/queries/drops.ts`. A drop and a reclaim are proposed with the transaction hooks
// (`use-transactions-api.ts`), which read this domain again when one of them is created or
// settles.

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { pendingDrops } from "@/lib/rewards";
import { queries } from "@/network/queries";
import { TRANSACTION_POLL_MS } from "@/network/queries/transactions";

/** Every drop of the organization. The page shows its own error. */
export const useDrops = (organizationId: string, { enabled = true } = {}) =>
  useQuery({
    ...queries.drops.list(organizationId),
    enabled,
    meta: { silent: true },
  });

/** One drop with its payrolls. The page shows its own error. */
export const useDrop = (dropId: string | undefined) =>
  useQuery({
    ...queries.drops.detail(dropId ?? ""),
    enabled: Boolean(dropId),
    meta: { silent: true },
  });

/**
 * Drops still being approved, signed or confirmed, across these treasuries: the same pending
 * lists as the treasury pages and the payroll page, so they share the cache. When a drop leaves
 * the list (confirmed, failed, withdrawn), the drops are read again: a confirmed one has just
 * been recorded.
 */
export function usePendingDrops(accountIds: readonly string[]) {
  const queryClient = useQueryClient();
  const results = useQueries({
    queries: accountIds.map((accountId) => ({
      ...queries.transactions.list(accountId, { filter: "pending" }),
      refetchInterval: TRANSACTION_POLL_MS,
      meta: { silent: true },
    })),
  });
  const drops = pendingDrops(results.flatMap((result) => result.data?.items ?? []));
  const ids = drops.map((drop) => drop.id).join(",");

  const seen = useRef<string[]>([]);
  useEffect(() => {
    const now = ids === "" ? [] : ids.split(",");
    const gone = seen.current.some((id) => !now.includes(id));
    seen.current = now;
    if (gone) void queryClient.invalidateQueries({ queryKey: queries.drops.all });
  }, [ids, queryClient]);

  return drops;
}

/**
 * Several drops with their payrolls, for the calendar: what each unlock date pays. The same
 * queries as each drop's page, so they share the cache.
 */
export function useDropDetails(dropIds: readonly string[]) {
  return useQueries({
    queries: dropIds.map((dropId) => ({
      ...queries.drops.detail(dropId),
      meta: { silent: true },
    })),
  });
}
