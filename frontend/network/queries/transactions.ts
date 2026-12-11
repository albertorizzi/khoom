import { queryOptions } from "@tanstack/react-query";
import { awaitsOutcome } from "@/lib/transactions";
import { client } from "../client";

const all = ["transactions"] as const;

/** How often a transaction in flight is read again: each read checks it, or sends it again. */
const CONFIRMATION_POLL_MS = 5_000;

export const transactionQueries = {
  all,

  /**
   * One transaction. Polls while it is in flight: `submitted`, or holding every signature with
   * a submit that could not reach the chain (the API sends it again on each read). Stops once
   * it confirms or fails.
   */
  get: (transactionId: string) =>
    queryOptions({
      queryKey: [...all, transactionId] as const,
      queryFn: ({ signal }) => client.transactions.get(transactionId, signal),
      refetchInterval: (query) => (awaitsOutcome(query.state.data) ? CONFIRMATION_POLL_MS : false),
    }),
};
