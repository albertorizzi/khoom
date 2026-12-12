import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";

// The root stays outside the object: inside it, TypeScript loses the literal types of the key.
const all = ["assets"] as const;

export const assetQueries = {
  all,
  /** A token's decimals do not change while the page is open: read once, kept. */
  info: (unit: string) =>
    queryOptions({
      queryKey: [...all, "info", unit] as const,
      queryFn: ({ signal }) => client.assets.info(unit, signal),
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: Number.POSITIVE_INFINITY,
    }),
  /** The server's fee configuration: fixed while it runs. */
  feeUnits: () =>
    queryOptions({
      queryKey: [...all, "fee-units"] as const,
      queryFn: ({ signal }) => client.assets.feeUnits(signal),
      staleTime: Number.POSITIVE_INFINITY,
    }),
};
