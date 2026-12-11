import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";

const all = ["accounts"] as const;

export const accountQueries = {
  /** Root key: invalidate when a treasury appears or confirms. */
  all,

  list: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, organizationId, "list"] as const,
      queryFn: ({ signal }) => client.accounts.list(organizationId, signal),
    }),

  get: (accountId: string) =>
    queryOptions({
      queryKey: [...all, accountId] as const,
      queryFn: ({ signal }) => client.accounts.get(accountId, signal),
    }),

  balance: (accountId: string) =>
    queryOptions({
      queryKey: [...all, accountId, "balance"] as const,
      queryFn: ({ signal }) => client.accounts.balance(accountId, signal),
    }),
};
