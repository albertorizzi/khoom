// Who may do what in an organization. Every organization route resolves its `:id` through
// this, from the session's user: no route reads an organization id from the body.
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { members, organizations } from "../db/schema.ts";
import { apiError } from "../errors.ts";

/**
 * The caller's membership of an organization, with the organization. A caller who is not a
 * member gets 403 whether or not the organization exists, so ids cannot be probed.
 */
export async function requireMembership(
  db: Db,
  organizationId: string,
  userId: string,
  { admin = false }: { admin?: boolean } = {},
) {
  const [row] = await db
    .select({ organization: organizations, member: members })
    .from(members)
    .innerJoin(organizations, eq(organizations.id, members.organizationId))
    .where(and(eq(members.organizationId, organizationId), eq(members.userId, userId)));
  if (!row) {
    throw apiError(403, "NOT_A_MEMBER", "You are not a member of that organization.");
  }
  if (admin && !row.member.isAdmin) {
    throw apiError(403, "NOT_AN_ADMIN", "Only an admin of the organization can do that.");
  }
  return row;
}
