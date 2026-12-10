import { useQuery } from "@tanstack/react-query";
import { queries } from "@/network/queries";

/**
 * Whether the API answers and which network it serves. The page shows the error itself
 * (`isError`), so no toast: this query is how the dApp tells it cannot reach the API at all.
 */
export const useHealth = () => useQuery({ ...queries.health.get(), meta: { silent: true } });
