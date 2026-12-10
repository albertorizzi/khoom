import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";
import { ApiRequestError } from "../errors";

// The root stays outside the object: inside it, TypeScript loses the literal types of the key.
const all = ["auth"] as const;

export const authQueries = {
  /** Root key: invalidating it reads the session again. */
  all,
  /**
   * The session, or null when there is none. A 401 is the signed-out answer, not a failure,
   * so it resolves instead of throwing — and it is never retried.
   */
  me: () =>
    queryOptions({
      queryKey: [...all, "me"] as const,
      queryFn: async ({ signal }) => {
        try {
          return await client.auth.me(signal);
        } catch (error) {
          if (error instanceof ApiRequestError && error.statusCode === 401) return null;
          throw error;
        }
      },
    }),
};
