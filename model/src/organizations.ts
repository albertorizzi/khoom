// A company (organization) and the people in it.
//   GET  /api/organizations/:id           → Organization
//   GET  /api/organizations/:id/members   → Member[]
import { type Static, Type } from "typebox";
import { Address, Hash28, IsoDateTime, Uuid } from "./common.ts";

export const Organization = Type.Object({
  id: Uuid,
  name: Type.String({ minLength: 1 }),
  /** Address of the treasury (`smart_account`), once created. */
  treasuryAddress: Type.Union([Address, Type.Null()]),
  createdAt: IsoDateTime,
});
export type Organization = Static<typeof Organization>;

export const Member = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  /** The user who accepted the invitation; null while it is still pending. */
  userId: Type.Union([Uuid, Type.Null()]),
  displayName: Type.String({ minLength: 1 }),
  /**
   * The three roles are independent flags, not one role: an admin who does not sign, or an
   * outside signer who does not run the app, are both valid (PRD §10.1).
   */
  isAdmin: Type.Boolean(),
  /** Part of the treasury's M-of-N. */
  isSigner: Type.Boolean(),
  /** Receives payroll and rewards. */
  isEmployee: Type.Boolean(),
  address: Address,
  /** Payment key hash of `address`; `smart_account` checks Cardano signatures against it. */
  paymentKeyHash: Hash28,
  twitter: Type.Optional(Type.String()),
  discord: Type.Optional(Type.String()),
});
export type Member = Static<typeof Member>;
