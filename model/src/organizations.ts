// A company (organization) and the people in it.
//   GET  /api/organizations/:id           → Organization
//   GET  /api/organizations/:id/members   → Member[]
import { type Static, Type } from "typebox";
import { Address, Hash28, IsoDateTime, Uuid } from "./common.ts";

export const Organization = Type.Object({
  id: Uuid,
  name: Type.String({ minLength: 1 }),
  /** Address of the treasury (ContractsLibrary smart wallet), once created. */
  treasuryAddress: Type.Union([Address, Type.Null()]),
  createdAt: IsoDateTime,
});
export type Organization = Static<typeof Organization>;

export const MemberRole = Type.Union([
  /** Signs treasury spends (part of the M-of-N floor). */
  Type.Literal("signer"),
  /** Receives payroll and rewards; cannot sign. */
  Type.Literal("employee"),
]);
export type MemberRole = Static<typeof MemberRole>;

export const Member = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  displayName: Type.String({ minLength: 1 }),
  role: MemberRole,
  address: Address,
  /** Payment key hash of `address`; the smart wallet checks signatures against it. */
  paymentKeyHash: Hash28,
  twitter: Type.Optional(Type.String()),
  discord: Type.Optional(Type.String()),
});
export type Member = Static<typeof Member>;
