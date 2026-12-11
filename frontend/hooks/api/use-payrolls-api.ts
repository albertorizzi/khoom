"use client";

// An organization's payroll, for its admins. Thin hooks over `network/queries/payrolls.ts`. A
// run and a reclaim are proposed with the transaction hooks (`use-transactions-api.ts`), which
// read this domain again when one of them is created or settles.

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { pendingRuns } from "@/lib/payroll";
import { queries } from "@/network/queries";
import { TRANSACTION_POLL_MS } from "@/network/queries/transactions";

/** Every funded month of the organization. The page shows its own error. */
export const usePayrolls = (organizationId: string, { enabled = true } = {}) =>
  useQuery({
    ...queries.payrolls.list(organizationId),
    enabled,
    meta: { silent: true },
  });

/** One month with its leaves. The page shows its own error. */
export const usePayroll = (payrollId: string | undefined) =>
  useQuery({
    ...queries.payrolls.detail(payrollId ?? ""),
    enabled: Boolean(payrollId),
    meta: { silent: true },
  });

/**
 * Payroll runs still being approved, signed or confirmed, across these treasuries: the pending
 * list of each, read again every few seconds while shown, so a run moving in another browser
 * shows here. The same queries as the treasury's own pending list, so they share the cache.
 * When a run leaves the list (confirmed, failed, withdrawn), the payroll is read again: a
 * confirmed run has just created its months.
 */
export function usePendingRuns(accountIds: readonly string[]) {
  const queryClient = useQueryClient();
  const results = useQueries({
    queries: accountIds.map((accountId) => ({
      ...queries.transactions.list(accountId, { filter: "pending" }),
      refetchInterval: TRANSACTION_POLL_MS,
      meta: { silent: true },
    })),
  });
  const runs = pendingRuns(results.flatMap((result) => result.data?.items ?? []));
  const ids = runs.map((run) => run.id).join(",");

  const seen = useRef<string[]>([]);
  useEffect(() => {
    const now = ids === "" ? [] : ids.split(",");
    const gone = seen.current.some((id) => !now.includes(id));
    seen.current = now;
    if (gone) void queryClient.invalidateQueries({ queryKey: queries.payrolls.all });
  }, [ids, queryClient]);

  return runs;
}
