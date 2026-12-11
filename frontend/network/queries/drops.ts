import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";
import { TRANSACTION_POLL_MS } from "./transactions";

const all = ["drops"] as const;

export const dropQueries = {
  /** Root key: a drop, a reclaim or a claim that settles reads every drop again. */
  all,

  /** The organization's drops, newest first. */
  list: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, "organization", organizationId] as const,
      queryFn: ({ signal }) => client.drops.list(organizationId, signal),
    }),

  /**
   * One drop with its payrolls. Read again every few seconds while one of them is being taken
   * back, so it shows as taken back when the reclaim lands.
   */
  detail: (dropId: string) =>
    queryOptions({
      queryKey: [...all, "detail", dropId] as const,
      queryFn: ({ signal }) => client.drops.get(dropId, signal),
      refetchInterval: (query) =>
        query.state.data?.payrolls.some((payroll) => payroll.pendingReclaimId !== null)
          ? TRANSACTION_POLL_MS
          : false,
    }),
};
