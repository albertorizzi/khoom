import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { type AssetFormat, assetFormat } from "@/lib/assets";
import { queries } from "@/network/queries";

/**
 * How the amounts of these assets are read and typed (`lib/assets.ts`): asks the API for each
 * token's decimals, once per page load. A token still being asked shows `…`; one the API could
 * not answer for stays in base units. Silent: a page never fails over a token's decimals.
 */
export function useAssetFormat(units: Iterable<string | null | undefined>): AssetFormat {
  const tokens = [...new Set(units)]
    .filter((unit): unit is string => !!unit && unit !== "lovelace")
    .sort();
  const answers = useQueries({
    queries: tokens.map((unit) => ({ ...queries.assets.info(unit), meta: { silent: true } })),
  });
  const known: Record<string, number> = {};
  const pending: string[] = [];
  tokens.forEach((unit, i) => {
    const answer = answers[i];
    if (answer?.data) known[unit] = answer.data.decimals;
    else if (answer?.isPending) pending.push(unit);
  });
  // One format per distinct answer, so a component re-renders only when a decimal arrives.
  const key = JSON.stringify([known, pending]);
  return useMemo(() => {
    const [decimals, asking] = JSON.parse(key) as [Record<string, number>, string[]];
    return assetFormat(decimals, new Set(asking));
  }, [key]);
}

/** The assets the Khoom fee can be paid in, ADA first; empty when the server charges none. */
export function useFeeUnits() {
  return useQuery({ ...queries.assets.feeUnits(), meta: { silent: true } });
}
