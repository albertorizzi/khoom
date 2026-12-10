import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";

// The root stays outside the object: inside it, TypeScript loses the literal types of the key.
const all = ["health"] as const;

export const healthQueries = {
  /** Root key: invalidating it reads the API's state again. */
  all,
  get: () =>
    queryOptions({
      queryKey: all,
      queryFn: ({ signal }) => client.health.get(signal),
    }),
};
