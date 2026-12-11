import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";

const all = ["transactions"] as const;

/** How often a submitted transaction is checked for its confirmation. */
const CONFIRMATION_POLL_MS = 5_000;

export const transactionQueries = {
  all,

  /** One transaction. Polls while it is `submitted`, and stops once it confirms or fails. */
  get: (transactionId: string) =>
    queryOptions({
      queryKey: [...all, transactionId] as const,
      queryFn: ({ signal }) => client.transactions.get(transactionId, signal),
      refetchInterval: (query) =>
        query.state.data?.status === "submitted" ? CONFIRMATION_POLL_MS : false,
    }),
};
