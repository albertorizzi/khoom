import type { TransactionActionsQuery, TransactionFilter } from "@khoom/model";
import { queryOptions } from "@tanstack/react-query";
import { awaitsOutcome } from "@/lib/transactions";
import { client } from "../client";

const all = ["transactions"] as const;

/**
 * How often a visible transaction in flight, or a visible pending list, is read again. The
 * backend owns correctness without it; polling only lets a second browser see the first one's
 * approvals and signatures. TanStack Query skips the interval while the tab is hidden.
 */
export const TRANSACTION_POLL_MS = 5_000;

/** One page of a treasury's list: the filter and the cursor change the answer. */
export type TransactionPage = { filter: TransactionFilter; cursor?: string };

export const transactionQueries = {
  all,
  actions: (page: TransactionActionsQuery = {}) =>
    queryOptions({
      queryKey: [...all, "actions", page] as const,
      queryFn: ({ signal }) => client.transactions.actions(page, signal),
      refetchInterval: 15_000,
      meta: { silent: true },
    }),

  /** Every list of one treasury, whatever the filter or page. */
  account: (accountId: string) => [...all, "account", accountId] as const,

  list: (accountId: string, { filter, cursor }: TransactionPage, limit = 20) =>
    queryOptions({
      queryKey: [...all, "account", accountId, { filter, cursor: cursor ?? null }] as const,
      queryFn: ({ signal }) =>
        client.transactions.list(accountId, { filter, cursor, limit }, signal),
    }),

  /** One transaction, followed until it confirms, fails or expires. */
  detail: (transactionId: string) =>
    queryOptions({
      queryKey: [...all, "detail", transactionId] as const,
      queryFn: ({ signal }) => client.transactions.get(transactionId, signal),
      refetchInterval: (query) => (awaitsOutcome(query.state.data) ? TRANSACTION_POLL_MS : false),
    }),
};
