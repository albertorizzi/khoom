import { type Static, Type } from "typebox";
import { UserWallet } from "./auth.ts";
import { IsoDateTime, Uuid } from "./common.ts";
import { TransactionSummary } from "./proposals.ts";

export const TransactionActionsQuery = Type.Object({
  organizationId: Type.Optional(Uuid),
  accountId: Type.Optional(Uuid),
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
});
export type TransactionActionsQuery = Static<typeof TransactionActionsQuery>;

export const TransactionAction = Type.Object({
  claimSource: Type.Optional(Type.Union([Type.Literal("salary"), Type.Literal("reward")])),
  transaction: TransactionSummary,
  organizationName: Type.String(),
  treasuryName: Type.Union([Type.String(), Type.Null()]),
  wallet: Type.Pick(UserWallet, ["chain", "address", "key"]),
});
export type TransactionAction = Static<typeof TransactionAction>;

export const TransactionActions = Type.Object({
  /** One page of the actions matching the query's filters. */
  items: Type.Array(TransactionAction),
  /** Every action of the caller, filters ignored: the badge count. Page with `nextOffset`. */
  total: Type.Integer(),
  byOrganization: Type.Array(Type.Object({ organizationId: Uuid, count: Type.Integer(), treasuryCount: Type.Integer() })),
  byAccount: Type.Array(Type.Object({ accountId: Uuid, count: Type.Integer() })),
  nextOffset: Type.Union([Type.Integer(), Type.Null()]),
});
export type TransactionActions = Static<typeof TransactionActions>;

export const OrganizationOverview = Type.Object({
  generatedAt: IsoDateTime,
  /** Null for members who cannot access treasury and payroll data. */
  operations: Type.Union([Type.Null(), Type.Object({
    activeTreasuries: Type.Integer(),
    pendingProposals: Type.Integer(),
    employees: Type.Integer(),
    activity: Type.Array(Type.Object({ date: Type.String(), count: Type.Integer() })),
  })]),
});
export type OrganizationOverview = Static<typeof OrganizationOverview>;
