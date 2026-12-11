// Reward drops (PRD R7, docs/REWARDS-PLAN.md): a treasury pays a CSV of addresses, split over a
// vesting schedule, through the proposal flow of `proposals.ts`. On chain a drop is payroll: one
// payroll UTxO per unlock date and shard, each recipient claiming from their wallet.
//
//   POST /api/accounts/:accountId/transactions/preview   { kind: reward_funding }
//   POST /api/accounts/:accountId/transactions           { kind: reward_funding }
import { type Static, Type } from "typebox";
import { AssetAmount } from "./accounts.ts";
import { Address, AssetUnit, Lovelace, Quantity } from "./common.ts";
import { PayDate } from "./payroll.ts";

/** At most this many recipients through the API. */
export const MAX_DROP_RECIPIENTS = 10_000;

/**
 * When a drop unlocks: `unlocks` dates `everyMonths` apart from `firstUnlock` (today or later),
 * on the same day of the month or the month's last day. A cliff is a later first unlock.
 */
export const DropSchedule = Type.Object({
  firstUnlock: PayDate,
  unlocks: Type.Integer({ minimum: 1, maximum: 24 }),
  everyMonths: Type.Union([Type.Literal(1), Type.Literal(3), Type.Literal(6), Type.Literal(12)]),
});
export type DropSchedule = Static<typeof DropSchedule>;

/**
 * A drop: the CSV's text, one `address,amount` line per recipient (a header line is allowed,
 * `;` with decimal commas too). Amounts in display units: ADA with 6 decimals, a token with the
 * decimals Khoom knows for it (`RewardFundingSummary.decimals`), otherwise in base units.
 */
export const RewardFundingRequest = Type.Object({
  unit: AssetUnit,
  /** About 110 bytes a line: 10,000 lines fit with room to spare. */
  csv: Type.String({ minLength: 1, maxLength: 2_000_000 }),
  schedule: DropSchedule,
  /** Off-chain name of the drop, e.g. "Q1 contributors". */
  label: Type.String({ minLength: 1, maxLength: 120 }),
});
export type RewardFundingRequest = Static<typeof RewardFundingRequest>;

/** The Khoom fee of a drop (PRD §11): flat, in the drop's asset. */
export const RewardFee = Type.Object({
  address: Address,
  /** In the drop's asset, smallest unit. */
  amount: Quantity,
  /** "20.00". */
  usd: Type.String({ pattern: "^[0-9]+\\.[0-9]{2}$" }),
  /** Lovelace that travels with a token fee, paid by the treasury. "0" for ADA. */
  accompanyingLovelace: Lovelace,
});
export type RewardFee = Static<typeof RewardFee>;

/** One unlock date of a drop: what becomes claimable then, over its shards. */
export const DropUnlock = Type.Object({
  date: PayDate,
  /** Every recipient's tranche of that date, together. */
  total: Quantity,
  /** Payroll UTxOs of that date: one per shard with recipients. */
  payrolls: Type.Integer({ minimum: 1 }),
});
export type DropUnlock = Static<typeof DropUnlock>;

export const DropRecipient = Type.Object({
  /** The CSV's line. */
  line: Type.Integer({ minimum: 1 }),
  address: Address,
  /** The whole amount, over every unlock. */
  amount: Quantity,
});
export type DropRecipient = Static<typeof DropRecipient>;

export const RewardFundingSummary = Type.Object({
  kind: Type.Literal("reward_funding"),
  unit: AssetUnit,
  /** How the CSV's amounts were read: 6 for ADA, the token's when Khoom knows them, else 0. */
  decimals: Type.Integer({ minimum: 0 }),
  label: Type.String(),
  schedule: DropSchedule,
  recipients: Type.Integer({ minimum: 1 }),
  /** Every recipient's amount together. */
  total: Quantity,
  /** In date order. */
  unlocks: Type.Array(DropUnlock),
  /** Recipients are split in this many groups, each its own payroll UTxO at every date. */
  shards: Type.Integer({ minimum: 1 }),
  /** The largest amounts, at most 10, for the review. */
  largest: Type.Array(DropRecipient),
  /** Lovelace locked with each payroll UTxO (its minimum ADA), returned by the last claim or a reclaim. */
  depositPerPayroll: Lovelace,
  /** Null when no fee address is configured. */
  fee: Type.Union([RewardFee, Type.Null()]),
  treasuryDebit: Type.Array(AssetAmount),
  treasuryRemainder: Type.Array(AssetAmount),
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type RewardFundingSummary = Static<typeof RewardFundingSummary>;
