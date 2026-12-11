import { queryOptions } from "@tanstack/react-query";
import { client } from "../client";

// The root stays outside the object: inside it, TypeScript loses the literal types of the key.
const all = ["organizations"] as const;

export const organizationQueries = {
  /** Root key: invalidating it reads the memberships again. */
  all,
  overview: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, organizationId, "overview"] as const,
      queryFn: ({ signal }) => client.organizations.overview(organizationId, signal),
      refetchInterval: 15_000,
      meta: { silent: true },
    }),

  /** The organizations this user belongs to. The switcher and `/dashboard` read this. */
  list: () =>
    queryOptions({
      queryKey: [...all, "list"] as const,
      queryFn: ({ signal }) => client.organizations.list(signal),
    }),

  /**
   * One organization, with the caller's roles and the treasury address. The whole of
   * `o/[orgId]` hangs off it, so it is also where a 403 for a stranger's id arrives.
   */
  get: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, organizationId] as const,
      queryFn: ({ signal }) => client.organizations.get(organizationId, signal),
      // The layout shows this one itself: no toast on top of the page's own sentence.
      meta: { silent: true },
    }),

  members: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, organizationId, "members"] as const,
      queryFn: ({ signal }) => client.organizations.members(organizationId, signal),
    }),

  /** Admins only: a non-admin member gets 403, so the page asks for it only when it may. */
  invitations: (organizationId: string) =>
    queryOptions({
      queryKey: [...all, organizationId, "invitations"] as const,
      queryFn: ({ signal }) => client.organizations.invitations(organizationId, signal),
    }),
};
