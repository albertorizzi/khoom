import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";
import { TRANSACTION_POLL_MS } from "./transactions";

const all = ["claims"] as const;

export const claimQueries = {
  /** Root key: a claim built, signed, withdrawn or confirmed reads the list again. */
  all,

  /**
   * The caller's salaries across organizations. Read again every few seconds while one is in
   * flight, so a claim by a colleague that holds the payroll shows when it lands.
   */
  mine: () =>
    queryOptions({
      queryKey: [...all, "mine"] as const,
      queryFn: ({ signal }) => client.claims.mine(signal),
      refetchInterval: (query) =>
        query.state.data?.some((claim) => claim.state === "in_flight")
          ? TRANSACTION_POLL_MS
          : false,
    }),
};
