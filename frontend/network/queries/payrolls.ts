import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";
import { TRANSACTION_POLL_MS } from "./transactions";

const all = ["payrolls"] as const;

export const payrollQueries = {
  /** Root key: a run or a reclaim that settles reads every payroll again. */
  all,

  /**
   * The organization's months of payroll, newest payday first. Read again every few seconds
   * while a reclaim is under way, so the month shows as taken back when it lands.
   */
  list: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, "organization", organizationId] as const,
      queryFn: ({ signal }) => client.payrolls.list(organizationId, signal),
      refetchInterval: (query) =>
        query.state.data?.some((period) => period.pendingReclaimId !== null)
          ? TRANSACTION_POLL_MS
          : false,
    }),

  /** One month with its leaves and who claimed them; followed the same way. */
  detail: (payrollId: string) =>
    queryOptions({
      queryKey: [...all, "detail", payrollId] as const,
      queryFn: ({ signal }) => client.payrolls.get(payrollId, signal),
      refetchInterval: (query) =>
        query.state.data?.pendingReclaimId ? TRANSACTION_POLL_MS : false,
    }),
};
