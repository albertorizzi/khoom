// Organizations, their members, and the invitations their admins send (PRD R2). Creating an
// organization is off-chain: a row, whose creator becomes its first admin.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  CreateInvitation,
  CreateOrganization,
  Invitation,
  Member,
  type Network,
  OrganizationOverview,
  OrganizationSummary,
  type Salary,
  UpdateMember,
  Uuid,
} from "@khoom/model";
import { and, desc, eq } from "drizzle-orm";
import { Type } from "typebox";
import { invitationMatchKey } from "../auth/address.ts";
import { invitations, members, organizations, userWallets } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { requireMembership } from "../organizations/access.ts";
import { organizationOverview } from "../organizations/overview.ts";
import { treasuryCounts } from "../organizations/treasuries.ts";
import { toInvitation, toMember, toSummary } from "../organizations/views.ts";
import { sessionUserId } from "../plugins/session.ts";

const OrganizationParams = Type.Object({ id: Uuid });
const MemberParams = Type.Object({ id: Uuid, memberId: Uuid });
const InvitationParams = Type.Object({ id: Uuid, invitationId: Uuid });

/** A salary goes with the employee role, and is more than nothing. */
function checkSalary(isEmployee: boolean, salary: Salary | null | undefined): void {
  if (isEmployee && !salary) {
    throw apiError(400, "SALARY_REQUIRED", "Give the employee a salary and its currency.");
  }
  if (!isEmployee && salary) {
    throw apiError(400, "SALARY_NOT_EMPLOYEE", "Only an employee has a salary.");
  }
  if (salary && BigInt(salary.quantity) === 0n) {
    throw apiError(400, "SALARY_ZERO", "A salary must be more than zero.");
  }
}

export const organizationRoutes: FastifyPluginAsyncTypebox<{
  network: Network;
  /** Named in the acceptance text, as in the sign-in message. */
  domain: string;
}> = async (app, opts) => {
  const db = app.db;
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/organizations/:id/overview",
    {
      schema: { params: OrganizationParams, response: { 200: OrganizationOverview } },
    },
    async (request) => organizationOverview(db, request.params.id, sessionUserId(request)),
  );

  app.post(
    "/api/organizations",
    { schema: { body: CreateOrganization, response: { 200: OrganizationSummary } } },
    async (request) => {
      const userId = sessionUserId(request);
      const { signerWallet } = request.body;
      // The creator is an admin, and an admin is always a signer: the schema requires the wallet.
      const [wallet] = await db
        .select()
        .from(userWallets)
        .where(
          and(
            eq(userWallets.chain, signerWallet.chain),
            eq(userWallets.key, signerWallet.key),
            eq(userWallets.userId, userId),
          ),
        );
      if (!wallet) {
        throw apiError(403, "WALLET_NOT_LINKED", "Choose one of your verified wallets to sign.");
      }
      return db.transaction(async (tx) => {
        const [organization] = await tx
          .insert(organizations)
          .values({ name: request.body.name, createdBy: userId })
          .returning();
        if (!organization) throw new Error("the organization was not created");
        const [member] = await tx
          .insert(members)
          .values({
            organizationId: organization.id,
            userId,
            displayName: request.body.displayName,
            isAdmin: true,
            isSigner: true,
            signerType: wallet.chain,
            signerKey: wallet.key,
          })
          .returning();
        if (!member) throw new Error("the admin was not created");
        return toSummary(organization, member, 0);
      });
    },
  );

  app.get(
    "/api/organizations",
    { schema: { response: { 200: Type.Array(OrganizationSummary) } } },
    async (request) => {
      const rows = await db
        .select({ organization: organizations, member: members })
        .from(members)
        .innerJoin(organizations, eq(organizations.id, members.organizationId))
        .where(eq(members.userId, sessionUserId(request)))
        .orderBy(organizations.createdAt);
      const counts = await treasuryCounts(
        db,
        rows.map((r) => r.organization.id),
      );
      return rows.map((r) =>
        toSummary(r.organization, r.member, counts.get(r.organization.id) ?? 0),
      );
    },
  );

  app.get(
    "/api/organizations/:id",
    { schema: { params: OrganizationParams, response: { 200: OrganizationSummary } } },
    async (request) => {
      const { organization, member } = await requireMembership(
        db,
        request.params.id,
        sessionUserId(request),
      );
      const counts = await treasuryCounts(db, [organization.id]);
      return toSummary(organization, member, counts.get(organization.id) ?? 0);
    },
  );

  app.get(
    "/api/organizations/:id/members",
    { schema: { params: OrganizationParams, response: { 200: Type.Array(Member) } } },
    async (request) => {
      const { member: me } = await requireMembership(db, request.params.id, sessionUserId(request));
      const rows = await db
        .select()
        .from(members)
        .where(eq(members.organizationId, request.params.id))
        .orderBy(members.createdAt);
      // Pay is for the admins and for the member it concerns.
      return rows.map((row) => toMember(row, { showSalary: me.isAdmin || row.id === me.id }));
    },
  );

  // An admin sets an employee's salary (M5.1); runs snapshot it, so a change applies to the next
  // run only. The payout address is not here: it is the employee's, from their invitation.
  app.patch(
    "/api/organizations/:id/members/:memberId",
    {
      schema: {
        params: MemberParams,
        body: UpdateMember,
        response: { 200: Member },
      },
    },
    async (request) => {
      await requireMembership(db, request.params.id, sessionUserId(request), { admin: true });
      const [row] = await db
        .select()
        .from(members)
        .where(
          and(
            eq(members.id, request.params.memberId),
            eq(members.organizationId, request.params.id),
          ),
        );
      if (!row) throw apiError(404, "MEMBER_NOT_FOUND", "There is no such member.");
      const { salary } = request.body;
      if (salary) checkSalary(row.isEmployee, salary);
      const [updated] = await db
        .update(members)
        .set({ salaryUnit: salary?.unit ?? null, salaryQuantity: salary?.quantity ?? null })
        .where(eq(members.id, row.id))
        .returning();
      return toMember(updated as typeof row);
    },
  );

  app.post(
    "/api/organizations/:id/invitations",
    {
      schema: { params: OrganizationParams, body: CreateInvitation, response: { 200: Invitation } },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const { organization } = await requireMembership(db, request.params.id, userId, {
        admin: true,
      });
      const { body } = request;
      if (body.roles.isAdmin && !body.roles.isSigner) {
        throw apiError(
          400,
          "ADMIN_MUST_SIGN",
          "An admin is always a signer: invite them with both roles.",
        );
      }
      const matchKey = invitationMatchKey(body.chain, body.address, body.roles, opts.network);
      checkSalary(body.roles.isEmployee, body.salary);

      const [row] = await db
        .insert(invitations)
        .values({
          organizationId: organization.id,
          chain: body.chain,
          address: body.address,
          matchKey,
          isAdmin: body.roles.isAdmin ?? false,
          isSigner: body.roles.isSigner,
          isEmployee: body.roles.isEmployee,
          displayName: body.displayName,
          twitter: body.twitter ?? null,
          discord: body.discord ?? null,
          salaryUnit: body.salary?.unit ?? null,
          salaryQuantity: body.salary?.quantity ?? null,
          invitedBy: userId,
        })
        // The partial unique index allows one pending invitation per wallet.
        .onConflictDoNothing()
        .returning();
      if (!row) {
        throw apiError(
          409,
          "ALREADY_INVITED",
          "That wallet already has a pending invitation here. Revoke it to send another.",
        );
      }
      return toInvitation(row, organization.name, opts.domain);
    },
  );

  app.get(
    "/api/organizations/:id/invitations",
    { schema: { params: OrganizationParams, response: { 200: Type.Array(Invitation) } } },
    async (request) => {
      const { organization } = await requireMembership(
        db,
        request.params.id,
        sessionUserId(request),
        { admin: true },
      );
      const rows = await db
        .select()
        .from(invitations)
        .where(eq(invitations.organizationId, organization.id))
        .orderBy(desc(invitations.createdAt));
      return rows.map((row) => toInvitation(row, organization.name, opts.domain));
    },
  );

  app.post(
    "/api/organizations/:id/invitations/:invitationId/revoke",
    { schema: { params: InvitationParams, response: { 200: Invitation } } },
    async (request) => {
      const userId = sessionUserId(request);
      const { organization } = await requireMembership(db, request.params.id, userId, {
        admin: true,
      });
      const [row] = await db
        .update(invitations)
        .set({ status: "revoked", decidedBy: userId, decidedAt: new Date() })
        .where(
          and(
            eq(invitations.id, request.params.invitationId),
            eq(invitations.organizationId, organization.id),
            eq(invitations.status, "pending"),
          ),
        )
        .returning();
      if (!row) {
        throw apiError(
          409,
          "INVITATION_CLOSED",
          "That invitation is unknown, or was already accepted, declined or revoked.",
        );
      }
      return toInvitation(row, organization.name, opts.domain);
    },
  );
};
