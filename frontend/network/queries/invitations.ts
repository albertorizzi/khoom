import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";
import { ApiRequestError } from "../errors";

// The root stays outside the object: inside it, TypeScript loses the literal types of the key.
const all = ["invitations"] as const;

export const invitationQueries = {
  /** Root key: invalidating it reads the inbox again. */
  all,

  /**
   * The invitations waiting for this user's wallets. Keyed on nothing: there is one session
   * per cache, and signing out drops every query that is not auth's.
   */
  mine: () =>
    queryOptions({
      queryKey: [...all, "mine"] as const,
      queryFn: ({ signal }) => client.invitations.mine(signal),
    }),

  /**
   * The share link's view, which needs no session. A 404 is a legitimate answer — "there is
   * no such invitation" — so it resolves to null for the page to show, and is never retried
   * or raised as a toast.
   */
  preview: (invitationId: string) =>
    queryOptions({
      queryKey: [...all, invitationId, "preview"] as const,
      queryFn: async ({ signal }) => {
        try {
          return await client.invitations.preview(invitationId, signal);
        } catch (error) {
          if (error instanceof ApiRequestError && error.statusCode === 404) return null;
          throw error;
        }
      },
      meta: { silent: true },
    }),
};
