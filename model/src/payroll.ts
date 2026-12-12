// Payroll (PRD R6, docs/PAYROLL-PLAN.md): a treasury funds one payroll UTxO per month for its
// employees, through the proposal flow of `proposals.ts`; each employee claims their own salary
// from their wallet once payday comes; the treasury can take back what is left at any time.
//
//   POST /api/accounts/:accountId/transactions/preview   { kind: payroll_funding | reclaim }
//   POST /api/accounts/:accountId/transactions           { kind: payroll_funding | reclaim }
//   GET  /api/organizations/:id/payrolls                 → PayrollPeriod[] (newest payday first)
//   GET  /api/payrolls/:payrollId                        → PayrollPeriodDetail
//   GET  /api/me/claims                                  → MyClaim[]
//   POST /api/payrolls/:payrollId/claims                 CreateClaim → TransactionDetail
//   PATCH /api/organizations/:id/members/:memberId       UpdateMember → Member
//
// A claim is then signed and sent like any transaction: `POST /api/transactions/:id/witnesses`.
import { type Static, Type } from "typebox";
import { AssetAmount } from "./accounts.ts";
import { Address, AssetUnit, IsoDateTime, Lovelace, Quantity, TxHash, Uuid } from "./common.ts";
import { Roles, Salary } from "./organizations.ts";
import { WalletContext } from "./transactions.ts";

/** A UTxO as `<txHash>#<index>`. A payroll's id is the UTxO its funding created. */
export const UtxoRef = Type.String({ pattern: "^[0-9a-f]{64}#[0-9]+$" });
export type UtxoRef = Static<typeof UtxoRef>;

/** A calendar day, `YYYY-MM-DD`, read in UTC: a payday opens at 00:00 UTC that day. */
export const PayDate = Type.String({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" });
export type PayDate = Static<typeof PayDate>;

/**
 * A funding run: `months` consecutive monthly paydays from `firstPayday`, one payroll UTxO each,
 * for the accepted employees in `memberIds` whose salary is in `unit`. One asset per run.
 */
export const PayrollFundingRequest = Type.Object({
  unit: AssetUnit,
  /** Today or later. */
  firstPayday: PayDate,
  months: Type.Integer({ minimum: 1, maximum: 12 }),
  memberIds: Type.Array(Uuid, { minItems: 1 }),
  /** Off-chain name of the run, e.g. "Salaries 2027". */
  label: Type.Optional(Type.String({ maxLength: 120 })),
  /** The asset the Khoom fee is paid in, one of `FeeUnits`; by default the run's asset when priced, else ADA. */
  feeUnit: Type.Optional(AssetUnit),
});
export type PayrollFundingRequest = Static<typeof PayrollFundingRequest>;

/** The assets the Khoom fee can be paid in, ADA first; empty when this server charges no fee. */
export const FeeUnits = Type.Object({
  units: Type.Array(AssetUnit),
});
export type FeeUnits = Static<typeof FeeUnits>;

/** Taking back what is left of a payroll into the treasury that funded it. */
export const ReclaimRequest = Type.Object({
  payrollId: UtxoRef,
});
export type ReclaimRequest = Static<typeof ReclaimRequest>;

/** The Khoom fee of a run (PRD §11): a price hypothesis, paid in ADA or a priced token. */
export const PayrollFee = Type.Object({
  address: Address,
  /** The asset it is paid in. Absent on runs proposed before the choice existed: the run's asset. */
  unit: Type.Optional(AssetUnit),
  /** In `unit`, smallest unit. */
  amount: Quantity,
  /** The same in USD, two decimals: "38.40". */
  usd: Type.String({ pattern: "^[0-9]+\\.[0-9]{2}$" }),
  /** Per month, after the discount. */
  usdPerMonth: Type.String({ pattern: "^[0-9]+\\.[0-9]{2}$" }),
  /** Percent off for prepaying months: 0, 20 or 35. */
  discount: Type.Integer({ minimum: 0, maximum: 100 }),
  /** Lovelace that travels with a token fee, paid by the treasury. "0" for ADA. */
  accompanyingLovelace: Lovelace,
});
export type PayrollFee = Static<typeof PayrollFee>;

export const PayrollEmployee = Type.Object({
  memberId: Uuid,
  displayName: Type.String(),
  address: Address,
  /** Paid every month, in the run's asset. */
  monthly: Quantity,
});
export type PayrollEmployee = Static<typeof PayrollEmployee>;

export const PayrollFundingSummary = Type.Object({
  kind: Type.Literal("payroll_funding"),
  unit: AssetUnit,
  label: Type.Union([Type.String(), Type.Null()]),
  /** One per payroll UTxO, in output order. */
  paydays: Type.Array(PayDate),
  employees: Type.Array(PayrollEmployee),
  /** Paid each month to all employees together. */
  monthlyTotal: Quantity,
  /** Paid over the whole run. */
  runTotal: Quantity,
  /** Lovelace locked with each payroll UTxO (its minimum ADA), returned by the last claim or a reclaim. */
  depositPerPayroll: Lovelace,
  /** Null when no fee address is configured. */
  fee: Type.Union([PayrollFee, Type.Null()]),
  /** Everything leaving the treasury. */
  treasuryDebit: Type.Array(AssetAmount),
  /** What the selected UTxOs bring back to the treasury. */
  treasuryRemainder: Type.Array(AssetAmount),
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type PayrollFundingSummary = Static<typeof PayrollFundingSummary>;

export const ReclaimSummary = Type.Object({
  kind: Type.Literal("reclaim"),
  payrollId: UtxoRef,
  /** The drop the payroll belongs to; absent or null for a payroll month. */
  dropId: Type.Optional(Type.Union([Uuid, Type.Null()])),
  label: Type.Union([Type.String(), Type.Null()]),
  payday: PayDate,
  unit: AssetUnit,
  /** Salaries not claimed yet, in the payroll's asset. */
  unclaimed: Quantity,
  /** Employees who have not claimed. */
  leavesLeft: Type.Integer({ minimum: 0 }),
  /** Everything the payroll UTxO holds, deposit included, back to the treasury. */
  returned: Type.Array(AssetAmount),
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type ReclaimSummary = Static<typeof ReclaimSummary>;

export const PayrollStatus = Type.Union([
  Type.Literal("open"),
  /** Every employee claimed. */
  Type.Literal("emptied"),
  /** The treasury took back what was left. */
  Type.Literal("reclaimed"),
]);
export type PayrollStatus = Static<typeof PayrollStatus>;

/** One month of payroll, for the organization's payroll page. */
export const PayrollPeriod = Type.Object({
  id: UtxoRef,
  organizationId: Uuid,
  accountId: Uuid,
  label: Type.Union([Type.String(), Type.Null()]),
  payday: PayDate,
  /** When claims open: payday at 00:00 UTC. */
  claimAfter: IsoDateTime,
  unit: AssetUnit,
  status: PayrollStatus,
  leafCount: Type.Integer({ minimum: 0 }),
  claimedCount: Type.Integer({ minimum: 0 }),
  claimedAmount: Quantity,
  unclaimedAmount: Quantity,
  /** The payroll UTxO now, null once emptied or reclaimed. */
  liveUtxo: Type.Union([UtxoRef, Type.Null()]),
  /** The proposal that funded it. */
  fundingTransactionId: Type.Union([Uuid, Type.Null()]),
  /** A reclaim proposal under way, if any. */
  pendingReclaimId: Type.Union([Uuid, Type.Null()]),
});
export type PayrollPeriod = Static<typeof PayrollPeriod>;

export const PayrollLeaf = Type.Object({
  memberId: Type.Union([Uuid, Type.Null()]),
  displayName: Type.Union([Type.String(), Type.Null()]),
  address: Address,
  amount: Quantity,
  /** The claim's transaction on chain, null while unclaimed. */
  claimTxHash: Type.Union([TxHash, Type.Null()]),
});
export type PayrollLeaf = Static<typeof PayrollLeaf>;

export const PayrollPeriodDetail = Type.Evaluate(
  Type.Intersect([PayrollPeriod, Type.Object({ leaves: Type.Array(PayrollLeaf) })]),
);
export type PayrollPeriodDetail = Static<typeof PayrollPeriodDetail>;

/**
 * Where the caller's salary of one payroll stands:
 * - `upcoming`: before payday;
 * - `claimable`: payday came and nobody holds the payroll UTxO;
 * - `in_flight`: a claim (theirs or another employee's) is being signed or confirmed;
 * - `claimed`: paid; `reclaimed`: the company took it back unclaimed.
 */
export const ClaimState = Type.Union([
  Type.Literal("upcoming"),
  Type.Literal("claimable"),
  Type.Literal("in_flight"),
  Type.Literal("claimed"),
  Type.Literal("reclaimed"),
]);
export type ClaimState = Static<typeof ClaimState>;

export const MyClaim = Type.Object({
  payrollId: UtxoRef,
  /** A salary (by membership) or a reward drop's tranche (by a wallet of the leaf's key). */
  source: Type.Union([Type.Literal("salary"), Type.Literal("reward")]),
  /** The drop, for a reward; `label` is its name. */
  dropId: Type.Union([Uuid, Type.Null()]),
  organization: Type.Object({ id: Uuid, name: Type.String() }),
  label: Type.Union([Type.String(), Type.Null()]),
  payday: PayDate,
  claimAfter: IsoDateTime,
  unit: AssetUnit,
  amount: Quantity,
  /** The payout address fixed in the payroll: where the claim pays. */
  address: Address,
  state: ClaimState,
  /** The caller's own claim transaction, while it is under way or once done. */
  claimTransactionId: Type.Union([Uuid, Type.Null()]),
  txHash: Type.Union([TxHash, Type.Null()]),
});
export type MyClaim = Static<typeof MyClaim>;

/** The claimant's wallet, freshly read: it pays the fee and shows the collateral. */
export const CreateClaim = Type.Object({
  wallet: WalletContext,
});
export type CreateClaim = Static<typeof CreateClaim>;

/** Organization roles and profile. Verified signing keys and payout addresses stay fixed. */
export const UpdateMember = Type.Object(
  {
    displayName: Type.Optional(Type.String({ minLength: 1, maxLength: 80, pattern: "\\S" })),
    roles: Type.Optional(Type.Object(Roles.properties, { additionalProperties: false })),
    salary: Type.Optional(Type.Union([Salary, Type.Null()])),
    twitter: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 80 }), Type.Null()])),
    discord: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 80 }), Type.Null()])),
  },
  { additionalProperties: false, minProperties: 1 },
);
export type UpdateMember = Static<typeof UpdateMember>;
