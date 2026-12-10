import type { ApiRequestError } from "@/network/errors";

declare module "@tanstack/react-query" {
  interface Register {
    // The network layer throws only ApiRequestError: `error` is typed in every query and mutation.
    defaultError: ApiRequestError;
    // `silent`: the component shows the error itself, no global toast.
    queryMeta: { silent?: boolean };
    mutationMeta: { silent?: boolean };
  }
}
