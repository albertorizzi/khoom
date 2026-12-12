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
import { Value } from "typebox/value";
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

function invitationFields(body: CreateInvitation, network: Network) {
  if (body.roles.isAdmin && !body.roles.isSigner) {
    throw apiError(
      400,
      "ADMIN_MUST_SIGN",
      "An admin is always a signer: invite them with both roles.",
    );
  }
  const matchKey = invitationMatchKey(body.chain, body.address, body.roles, network);
  checkSalary(body.roles.isEmployee, body.salary);
  return {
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
  };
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

  // Organization roles do not change a treasury's settings. Keep the verified keys and payout
  // address when a role is disabled: existing treasuries and funded payrolls still use them.
  app.patch(
    "/api/organizations/:id/members/:memberId",
    {
      // Check the original body before Fastify strips additional properties. Otherwise a
      // forbidden wallet-only edit becomes an empty patch after validation.
      preValidation: async (request) => {
        if (!Value.Check(UpdateMember, request.body)) {
          throw apiError(
            400,
            "BAD_REQUEST",
            "Provide valid member profile fields, roles or salary. Signing keys and payout addresses cannot be edited.",
          );
        }
      },
      schema: {
        params: MemberParams,
        body: UpdateMember,
        response: { 200: Member },
      },
    },
    async (request) => {
      return db.transaction(async (tx) => {
        // Serialize edits in this organization, including two admins demoting each other.
        await tx
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, request.params.id))
          .for("update");
        await requireMembership(tx, request.params.id, sessionUserId(request), { admin: true });
        const [row] = await tx
          .select()
          .from(members)
          .where(
            and(
              eq(members.id, request.params.memberId),
              eq(members.organizationId, request.params.id),
            ),
          );
        if (!row) throw apiError(404, "MEMBER_NOT_FOUND", "There is no such member.");
        const { salary, roles, displayName, twitter, discord } = request.body;
        let payoutAddress = row.payoutAddress;
        if (roles) {
          if (roles.isAdmin && !roles.isSigner) {
            throw apiError(400, "ADMIN_MUST_SIGN", "An admin is always a signer.");
          }
          if (!roles.isSigner && !roles.isEmployee) {
            throw apiError(400, "ROLE_REQUIRED", "Keep at least one role for the member.");
          }
          if (roles.isSigner && (!row.signerType || !row.signerKey)) {
            throw apiError(
              409,
              "SIGNER_INVITATION_REQUIRED",
              "Invite their wallet as a signer so they can verify their signing key.",
            );
          }
          if (roles.isEmployee && !payoutAddress) {
            // A registered Cardano signer has already proved this wallet at sign-in.
            if (row.userId && row.signerType === "cardano" && row.signerKey) {
              const [wallet] = await tx
                .select()
                .from(userWallets)
                .where(
                  and(
                    eq(userWallets.userId, row.userId),
                    eq(userWallets.chain, "cardano"),
                    eq(userWallets.key, row.signerKey),
                  ),
                );
              if (wallet) {
                invitationMatchKey(
                  "cardano",
                  wallet.address,
                  { isSigner: false, isEmployee: true },
                  opts.network,
                );
                payoutAddress = wallet.address;
              }
            }
            if (!payoutAddress) {
              throw apiError(
                409,
                "EMPLOYEE_INVITATION_REQUIRED",
                "Invite their Cardano wallet as an employee to verify where payroll pays them.",
              );
            }
          }
          if (row.isAdmin && !roles.isAdmin) {
            const admins = await tx
              .select({ id: members.id })
              .from(members)
              .where(
                and(eq(members.organizationId, row.organizationId), eq(members.isAdmin, true)),
              );
            if (admins.length === 1) {
              throw apiError(
                409,
                "LAST_ADMIN",
                "Assign another admin before removing the last admin role.",
              );
            }
          }
        }
        const isEmployee = roles?.isEmployee ?? row.isEmployee;
        if (salary) checkSalary(isEmployee, salary);
        const [updated] = await tx
          .update(members)
          .set({
            ...(displayName !== undefined && { displayName: displayName.trim() }),
            ...(roles && {
              isAdmin: roles.isAdmin,
              isSigner: roles.isSigner,
              isEmployee: roles.isEmployee,
            }),
            ...(twitter !== undefined && { twitter }),
            ...(discord !== undefined && { discord }),
            ...(payoutAddress !== row.payoutAddress && { payoutAddress }),
            ...(!isEmployee || salary !== undefined
              ? {
                  salaryUnit: isEmployee ? (salary?.unit ?? null) : null,
                  salaryQuantity: isEmployee ? (salary?.quantity ?? null) : null,
                }
              : {}),
          })
          .where(eq(members.id, row.id))
          .returning();
        return toMember(updated as typeof row);
      });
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
      const fields = invitationFields(request.body, opts.network);

      const [row] = await db
        .insert(invitations)
        .values({
          organizationId: organization.id,
          ...fields,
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

  // A changed invitation gets a fresh id and acceptance message. The old link cannot accept
  // stale roles, even when acceptance races the edit; either transaction wins, never both.
  app.patch(
    "/api/organizations/:id/invitations/:invitationId",
    { schema: { params: InvitationParams, body: CreateInvitation, response: { 200: Invitation } } },
    async (request) => {
      const userId = sessionUserId(request);
      const { organization } = await requireMembership(db, request.params.id, userId, {
        admin: true,
      });
      const fields = invitationFields(request.body, opts.network);
      const row = await db.transaction(async (tx) => {
        const [revoked] = await tx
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
        if (!revoked) {
          throw apiError(409, "INVITATION_CLOSED", "Only a pending invitation can be edited.");
        }
        const [created] = await tx
          .insert(invitations)
          .values({
            organizationId: organization.id,
            invitedBy: userId,
            ...fields,
          })
          .onConflictDoNothing()
          .returning();
        if (!created) {
          throw apiError(
            409,
            "ALREADY_INVITED",
            "That wallet already has a pending invitation here.",
          );
        }
        return created;
      });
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
