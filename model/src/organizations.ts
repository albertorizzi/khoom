// A company (organization), the people in it, and how they join it (PRD R2).
//   POST /api/organizations                                   CreateOrganization → OrganizationSummary
//   GET  /api/organizations                                   → OrganizationSummary[]   (mine)
//   GET  /api/organizations/:id                               → OrganizationSummary     (members)
//   GET  /api/organizations/:id/members                       → Member[]                (members)
//   POST /api/organizations/:id/invitations                   CreateInvitation → Invitation (admins)
//   PATCH /api/organizations/:id/invitations/:invitationId    CreateInvitation → Invitation (admins; replaces pending link)
//   GET  /api/organizations/:id/invitations                   → Invitation[]            (admins)
//   POST /api/organizations/:id/invitations/:invitationId/revoke → Invitation          (admins)
//   GET  /api/invitations                                     → Invitation[]  (pending, for my wallets)
//   GET  /api/invitations/:id                                 → InvitationPreview (public: the share link)
//   POST /api/invitations/:id/accept                          AcceptInvitation → Member
//   POST /api/invitations/:id/decline                         → Invitation
import { type Static, Type } from "typebox";
import { Chain, SignedProof, UserWallet, WalletAddress } from "./auth.ts";
import { Address, AssetUnit, IsoDateTime, Quantity, Uuid } from "./common.ts";

/**
 * What someone is in an organization. Independent flags, except that an admin is always a signer
 * (PRD §10.1): `isAdmin` implies `isSigner`. An outside signer who does not run the app is valid.
 */
export const Roles = Type.Object({
  isAdmin: Type.Boolean(),
  /** Part of the treasury's M-of-N. */
  isSigner: Type.Boolean(),
  /** Receives payroll. */
  isEmployee: Type.Boolean(),
});
export type Roles = Static<typeof Roles>;

/** A salary: so much of one asset per period, in the asset's smallest unit. */
export const Salary = Type.Object({
  unit: AssetUnit,
  quantity: Quantity,
});
export type Salary = Static<typeof Salary>;

const DisplayName = Type.String({ minLength: 1, maxLength: 80 });
const Handle = Type.String({ minLength: 1, maxLength: 80 });

export const Organization = Type.Object({
  id: Uuid,
  name: Type.String({ minLength: 1 }),
  /** How many active treasuries (`smart_account`) the organization has. */
  treasuryCount: Type.Integer({ minimum: 0 }),
  createdAt: IsoDateTime,
});
export type Organization = Static<typeof Organization>;

/** An organization as one of its members sees it: with what they are in it. */
export const OrganizationSummary = Type.Intersect([Organization, Type.Object({ roles: Roles })]);
export type OrganizationSummary = Static<typeof OrganizationSummary>;

export const CreateOrganization = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  /** How the creator, who becomes its first admin, is shown to the others. */
  displayName: DisplayName,
  /** A wallet already verified by this user: the creator is an admin, so also a signer with it. */
  signerWallet: Type.Pick(UserWallet, ["chain", "key"]),
});
export type CreateOrganization = Static<typeof CreateOrganization>;

/**
 * The key a signer signs with, as `smart_account` lists it: the payment key hash on Cardano,
 * the 33-byte compressed public key on Ethereum and Bitcoin, recovered from a verified signature.
 */
export const SignerKey = Type.Object({
  chain: Chain,
  key: Type.String({ pattern: "^([0-9a-f]{2})+$" }),
});
export type SignerKey = Static<typeof SignerKey>;

export const Member = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  /** The user behind the member: null only if that user was deleted. */
  userId: Type.Union([Uuid, Type.Null()]),
  displayName: DisplayName,
  roles: Roles,
  /** Verified signing key, retained when the organization signer role is disabled. */
  signer: Type.Union([SignerKey, Type.Null()]),
  /** Verified payroll address, retained when the employee role is disabled. */
  payoutAddress: Type.Union([Address, Type.Null()]),
  salary: Type.Union([Salary, Type.Null()]),
  twitter: Type.Union([Handle, Type.Null()]),
  discord: Type.Union([Handle, Type.Null()]),
  createdAt: IsoDateTime,
});
export type Member = Static<typeof Member>;

// ------------------------------------------------------------------ invitations

export const InvitationStatus = Type.Union([
  Type.Literal("pending"),
  Type.Literal("accepted"),
  Type.Literal("declined"),
  Type.Literal("revoked"),
]);
export type InvitationStatus = Static<typeof InvitationStatus>;

/** Roles of an invitation. `isAdmin: true` requires `isSigner: true` (refused with ADMIN_MUST_SIGN). */
export const InvitedRoles = Type.Object({
  isAdmin: Type.Optional(Type.Boolean()),
  isSigner: Type.Boolean(),
  isEmployee: Type.Boolean(),
});
export type InvitedRoles = Static<typeof InvitedRoles>;

/**
 * An admin invites a wallet. A Cardano invite matches any address of the same payment key;
 * Ethereum and Bitcoin invites match their addresses. Employees are paid on Cardano, so
 * they are invited by a Cardano address, which is also where payroll pays them.
 */
export const CreateInvitation = Type.Object({
  chain: Chain,
  address: WalletAddress,
  roles: InvitedRoles,
  displayName: DisplayName,
  twitter: Type.Optional(Handle),
  discord: Type.Optional(Handle),
  /** Required for employees, refused for anyone else. */
  salary: Type.Optional(Salary),
});
export type CreateInvitation = Static<typeof CreateInvitation>;

export const Invitation = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  organizationName: Type.String(),
  chain: Chain,
  address: WalletAddress,
  roles: InvitedRoles,
  displayName: DisplayName,
  twitter: Type.Union([Handle, Type.Null()]),
  discord: Type.Union([Handle, Type.Null()]),
  salary: Type.Union([Salary, Type.Null()]),
  status: InvitationStatus,
  createdAt: IsoDateTime,
  decidedAt: Type.Union([IsoDateTime, Type.Null()]),
  /** The exact text a signer signs to accept. */
  acceptMessage: Type.String(),
});
export type Invitation = Static<typeof Invitation>;

/**
 * What the share link shows to whoever opens it, signed in or not: enough to recognise the
 * invitation, nothing about pay.
 */
export const InvitationPreview = Type.Object({
  id: Uuid,
  organizationName: Type.String(),
  chain: Chain,
  address: WalletAddress,
  roles: InvitedRoles,
  displayName: DisplayName,
  status: InvitationStatus,
});
export type InvitationPreview = Static<typeof InvitationPreview>;

/**
 * Accepting. The invitee is signed in with the invited wallet; a signer also signs the
 * invitation's `acceptMessage` with it, which proves the key before it enters the M-of-N.
 */
export const AcceptInvitation = Type.Object({
  /** Required when the invitation makes a signer. */
  proof: Type.Optional(SignedProof),
});
export type AcceptInvitation = Static<typeof AcceptInvitation>;
