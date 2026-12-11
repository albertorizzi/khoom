// The invitee's side of an invitation (PRD R2): the share link, the invitations waiting for
// the wallets a user has proved, and accepting or declining one.
//
// An invitation is for a wallet, not for a person: whoever accepts it must be signed in with
// that wallet (or have linked it). A signer also signs the invitation's text with it, which
// proves the key before it enters the M-of-N, so a typo can never lock a treasury.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { AcceptInvitation, Invitation, InvitationPreview, Member, Uuid } from "@khoom/model";
import { ProofError, verifyProof } from "@khoom/off-chain";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { Type } from "typebox";
import type { Db } from "../db/client.ts";
import { invitations, members, organizations, userWallets } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { acceptMessage, toInvitation, toMember, toPreview } from "../organizations/views.ts";
import { sessionUserId } from "../plugins/session.ts";

const InvitationParams = Type.Object({ id: Uuid });

type InvitationRow = typeof invitations.$inferSelect;

const CLOSED = () =>
  apiError(409, "INVITATION_CLOSED", "That invitation was already accepted, declined or revoked.");

async function loadInvitation(db: Db, id: string) {
  const [row] = await db
    .select({ invitation: invitations, organizationName: organizations.name })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .where(eq(invitations.id, id));
  if (!row) throw apiError(404, "INVITATION_NOT_FOUND", "There is no such invitation.");
  return row;
}

/**
 * The caller's wallet the invitation is for. Cardano matches on the payment key hash, so any
 * address of the invited key will do; Ethereum and Bitcoin on the address.
 */
async function inviteeWallet(db: Db, userId: string, invitation: InvitationRow) {
  const sameWallet =
    invitation.chain === "ethereum"
      ? sql`lower(${userWallets.address}) = ${invitation.matchKey}`
      : invitation.chain === "bitcoin"
        ? eq(userWallets.address, invitation.matchKey)
        : eq(userWallets.key, invitation.matchKey);
  const [wallet] = await db
    .select()
    .from(userWallets)
    .where(
      and(eq(userWallets.userId, userId), eq(userWallets.chain, invitation.chain), sameWallet),
    );
  if (!wallet) {
    throw apiError(
      403,
      "NOT_INVITEE",
      "This invitation is for another wallet. Sign in with it, or link it to your account.",
    );
  }
  return wallet;
}

/** Why an acceptance signature was refused, in the codes sign-in uses. */
const PROOF_ERROR_CODE = {
  "invalid-signature": "INVALID_SIGNATURE",
  "address-mismatch": "ADDRESS_MISMATCH",
  "unsigned-address": "INVALID_ADDRESS",
  "unsupported-chain": "UNSUPPORTED_CHAIN",
} as const;

export const invitationRoutes: FastifyPluginAsyncTypebox<{ domain: string }> = async (
  app,
  opts,
) => {
  const db = app.db;

  // Public: the share link must say what it is before anyone signs in.
  app.get(
    "/api/invitations/:id",
    { schema: { params: InvitationParams, response: { 200: InvitationPreview } } },
    async (request) => {
      const { invitation, organizationName } = await loadInvitation(db, request.params.id);
      return toPreview(invitation, organizationName);
    },
  );

  app.get(
    "/api/invitations",
    { preHandler: app.requireSession, schema: { response: { 200: Type.Array(Invitation) } } },
    async (request) => {
      const wallets = await db
        .select()
        .from(userWallets)
        .where(eq(userWallets.userId, sessionUserId(request)));
      const cardano = wallets.filter((w) => w.chain === "cardano").map((w) => w.key);
      const ethereum = wallets
        .filter((w) => w.chain === "ethereum")
        .map((w) => w.address.toLowerCase());
      const bitcoin = wallets.filter((w) => w.chain === "bitcoin").map((w) => w.address);
      const mine = [
        ...(cardano.length
          ? [and(eq(invitations.chain, "cardano"), inArray(invitations.matchKey, cardano))]
          : []),
        ...(ethereum.length
          ? [and(eq(invitations.chain, "ethereum"), inArray(invitations.matchKey, ethereum))]
          : []),
        ...(bitcoin.length
          ? [and(eq(invitations.chain, "bitcoin"), inArray(invitations.matchKey, bitcoin))]
          : []),
      ];
      if (mine.length === 0) return [];
      const rows = await db
        .select({ invitation: invitations, organizationName: organizations.name })
        .from(invitations)
        .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
        .where(and(eq(invitations.status, "pending"), or(...mine)))
        .orderBy(invitations.createdAt);
      return rows.map((r) => toInvitation(r.invitation, r.organizationName, opts.domain));
    },
  );

  app.post(
    "/api/invitations/:id/accept",
    {
      preHandler: app.requireSession,
      schema: { params: InvitationParams, body: AcceptInvitation, response: { 200: Member } },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const { invitation, organizationName } = await loadInvitation(db, request.params.id);
      if (invitation.status !== "pending") throw CLOSED();
      const wallet = await inviteeWallet(db, userId, invitation);

      // A signer proves the key by signing the invitation's text with it. An admin is always a
      // signer, so a stored admin invitation without the signer flag (from before that rule)
      // asks for the signature too.
      const signs = invitation.isSigner || invitation.isAdmin;
      let signerKey: string | null = null;
      const { proof } = request.body;
      if (signs) {
        if (!proof) {
          throw apiError(
            400,
            "PROOF_REQUIRED",
            "Sign the invitation with your wallet to become a signer.",
          );
        }
        if (proof.chain !== invitation.chain) {
          throw apiError(
            400,
            "CHAIN_MISMATCH",
            "That signature is not of the invited wallet's chain.",
          );
        }
        try {
          ({ key: signerKey } = await verifyProof({
            message: acceptMessage(invitation, organizationName, opts.domain),
            address: wallet.address,
            proof,
          }));
        } catch (error) {
          if (error instanceof ProofError) {
            throw apiError(
              401,
              PROOF_ERROR_CODE[error.reason],
              "That signature does not prove the invited key.",
            );
          }
          throw error;
        }
      }

      const member = await db.transaction(async (tx) => {
        // Closed in the same statement that checks it: of two acceptances, one wins.
        const [closed] = await tx
          .update(invitations)
          .set({
            status: "accepted",
            decidedBy: userId,
            decidedAt: new Date(),
            acceptanceSignature: signs ? proof : null,
          })
          .where(and(eq(invitations.id, invitation.id), eq(invitations.status, "pending")))
          .returning();
        if (!closed) throw CLOSED();

        if (signerKey) {
          const [holder] = await tx
            .select({ userId: members.userId })
            .from(members)
            .where(
              and(
                eq(members.organizationId, invitation.organizationId),
                eq(members.signerType, invitation.chain),
                eq(members.signerKey, signerKey),
              ),
            );
          if (holder && holder.userId !== userId) {
            throw apiError(409, "KEY_TAKEN", "Another member already signs with that key.");
          }
        }

        const roles = {
          ...(invitation.isAdmin && { isAdmin: true }),
          ...(signs && { isSigner: true, signerType: invitation.chain, signerKey }),
          ...(invitation.isEmployee && {
            isEmployee: true,
            payoutAddress: invitation.address,
            salaryUnit: invitation.salaryUnit,
            salaryQuantity: invitation.salaryQuantity,
          }),
        };
        const [existing] = await tx
          .select()
          .from(members)
          .where(
            and(eq(members.organizationId, invitation.organizationId), eq(members.userId, userId)),
          );
        // Already in the organization (its admin, say): the invitation adds roles to them.
        if (existing) {
          if (signs && existing.isSigner && existing.signerKey !== signerKey) {
            throw apiError(
              409,
              "ALREADY_SIGNER",
              "You already sign for this organization with another key.",
            );
          }
          const [updated] = await tx
            .update(members)
            .set(roles)
            .where(eq(members.id, existing.id))
            .returning();
          return updated;
        }
        const [created] = await tx
          .insert(members)
          .values({
            organizationId: invitation.organizationId,
            userId,
            displayName: invitation.displayName,
            twitter: invitation.twitter,
            discord: invitation.discord,
            ...roles,
          })
          .returning();
        return created;
      });
      if (!member) throw new Error("the member was not stored");
      return toMember(member);
    },
  );

  app.post(
    "/api/invitations/:id/decline",
    {
      preHandler: app.requireSession,
      schema: { params: InvitationParams, response: { 200: Invitation } },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const { invitation, organizationName } = await loadInvitation(db, request.params.id);
      if (invitation.status !== "pending") throw CLOSED();
      await inviteeWallet(db, userId, invitation);
      const [row] = await db
        .update(invitations)
        .set({ status: "declined", decidedBy: userId, decidedAt: new Date() })
        .where(and(eq(invitations.id, invitation.id), eq(invitations.status, "pending")))
        .returning();
      if (!row) throw CLOSED();
      return toInvitation(row, organizationName, opts.domain);
    },
  );
};
