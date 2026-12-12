// Proposals: a payment or a settings change of a treasury, from the proposer's review to the
// chain. One lifecycle for every kind (PRD R4):
//   1. an admin who is a Cardano signer of the treasury previews and publishes it; its account
//      UTxOs are reserved and the exact outputs and digest are fixed;
//   2. selected external signers approve; open payments first fill their group;
//   3. the proposer prepares the final transaction with their wallet (fee and collateral);
//   4. the selected Cardano signers sign it, and the backend submits it.
//
//   POST /api/accounts/:accountId/transactions/preview   PreviewTransaction → TransactionPreview
//   POST /api/accounts/:accountId/transactions           CreateTransaction → TransactionDetail
//   GET  /api/accounts/:accountId/transactions           ?filter&cursor&limit → TransactionList
//   GET  /api/transactions/:id                           → TransactionDetail
//   POST /api/transactions/:id/approvals                 AddApproval → TransactionDetail
//   POST /api/transactions/:id/build                     BuildTransaction → TransactionDetail
//   POST /api/transactions/:id/witnesses                 AddWitness → TransactionDetail
//   POST /api/transactions/:id/discard                   → TransactionDetail (unbuilt only)
import { type Static, Type } from "typebox";
import { AssetAmount, SignerRef, SpendRuleSpec, SpendRuleView } from "./accounts.ts";
import { Chain, SignedProof } from "./auth.ts";
import {
  Address,
  AssetUnit,
  CborHex,
  Hash28,
  IsoDateTime,
  Lovelace,
  Quantity,
  TxHash,
  Uuid,
} from "./common.ts";
import {
  PayrollFundingRequest,
  PayrollFundingSummary,
  ReclaimRequest,
  ReclaimSummary,
} from "./payroll.ts";
import { RewardFundingRequest, RewardFundingSummary } from "./rewards.ts";
import { TransactionKind, TransactionStatus, WalletContext } from "./transactions.ts";

/**
 * What a transaction waits for, derived from its status and its approvals and witnesses:
 * - `external_approvals`: selected Ethereum / Bitcoin signers have not all approved yet;
 * - `ready_to_build`: every external approval is in, the proposer prepares the transaction;
 * - `cardano_signatures`: the final transaction waits for Cardano witnesses;
 * - `sending`: every witness is in, the submit is retried after an uncertain delivery;
 * - then `submitted`, `confirmed`, `failed`, `expired`.
 */
export const TransactionPhase = Type.Union([
  Type.Literal("collecting_participants"),
  Type.Literal("external_approvals"),
  Type.Literal("ready_to_build"),
  Type.Literal("cardano_signatures"),
  Type.Literal("sending"),
  Type.Literal("submitted"),
  Type.Literal("confirmed"),
  Type.Literal("failed"),
  Type.Literal("expired"),
]);
export type TransactionPhase = Static<typeof TransactionPhase>;

/** One wallet recipient; legacy single-asset requests remain accepted. */
const SpendContext = { recipient: Address, purpose: Type.Optional(Type.String({ maxLength: 120 })) };
export const SpendRequest = Type.Union([
  Type.Object({ ...SpendContext, assets: Type.Array(AssetAmount, { minItems: 1 }) }),
  Type.Object({ ...SpendContext, unit: AssetUnit, quantity: Quantity }),
]);
export type SpendRequest = Static<typeof SpendRequest>;

export const ApprovalMode = Type.Union([Type.Literal("open"), Type.Literal("selected")]);
export type ApprovalMode = Static<typeof ApprovalMode>;

/**
 * The next signers and threshold, and optionally the next spend rules: given, they replace the
 * current ones (an empty list removes them all); left out, the current ones are kept.
 */
export const SettingsChangeRequest = Type.Object({
  signerMemberIds: Type.Array(Uuid, { minItems: 1 }),
  threshold: Type.Integer({ minimum: 1 }),
  spendRules: Type.Optional(Type.Array(SpendRuleSpec, { maxItems: 2 })),
  purpose: Type.Optional(Type.String({ maxLength: 120 })),
});
export type SettingsChangeRequest = Static<typeof SettingsChangeRequest>;

/**
 * A swap between ADA and one token on Minswap DEX V2 (spec/swap.md), preprod only. `unitIn` is
 * what the treasury pays, `unitOut` what it buys: one of them is `lovelace`. `amountIn` is in
 * `unitIn`'s smallest unit; `slippageBps` from 1 (0.01%) to 1,000 (10%).
 */
export const SwapRequest = Type.Object({
  unitIn: AssetUnit,
  unitOut: AssetUnit,
  amountIn: Quantity,
  slippageBps: Type.Integer({ minimum: 1, maximum: 1000 }),
  purpose: Type.Optional(Type.String({ maxLength: 120 })),
});
export type SwapRequest = Static<typeof SwapRequest>;

/**
 * `GET /api/swaps/quote`: what the pool pays now for `amountIn` of `unitIn` (spec/swap.md, "The
 * live quote"). The same pair and slippage rules as a `SwapRequest`; nothing is built or stored.
 */
export const SwapQuoteQuery = Type.Object({
  unitIn: AssetUnit,
  unitOut: AssetUnit,
  amountIn: Quantity,
  slippageBps: Type.Integer({ minimum: 1, maximum: 1000 }),
});
export type SwapQuoteQuery = Static<typeof SwapQuoteQuery>;

/**
 * Khoom's fee on a swap (PRD §11, spec/swap.md "The Khoom fee"): a share of the swap's value by
 * tier, always paid in ADA to Khoom's address as one more approved output.
 */
export const SwapFee = Type.Object({
  address: Address,
  amount: Lovelace,
  /** The same in USD, two decimals: "0.75". */
  usd: Type.String({ pattern: "^[0-9]+\\.[0-9]{2}$" }),
  /** The tier's rate, in basis points: 30, 20 or 10. */
  bps: Type.Integer({ minimum: 0 }),
});
export type SwapFee = Static<typeof SwapFee>;

/** A live quote: shown while the amount is typed, priced again when the swap is reviewed. */
export const SwapQuote = Type.Object({
  /** The pool UTxO the quote was read from. */
  pool: Type.Object({ txHash: TxHash, outputIndex: Type.Integer({ minimum: 0 }) }),
  unitIn: AssetUnit,
  unitOut: AssetUnit,
  amountIn: Quantity,
  expectedOut: Quantity,
  minimumReceive: Quantity,
  slippageBps: Type.Integer({ minimum: 1 }),
  poolFeeBps: Type.Integer({ minimum: 0 }),
  priceImpactBps: Type.Integer({ minimum: 0 }),
  /** The fee the review would add for this amount; null when the swap carries none. */
  khoomFee: Type.Union([SwapFee, Type.Null()]),
  quotedAt: IsoDateTime,
});
export type SwapQuote = Static<typeof SwapQuote>;

/**
 * A proposal to review. `approverMemberIds`: exactly M current signers of the treasury, the
 * proposer among them in selected mode. Open proposals (payments, swaps, payroll runs, reward
 * drops) omit the group and fill it through verified participation before preparation.
 */
export const PreviewTransaction = Type.Union([
  Type.Object({
    kind: Type.Literal("spend"),
    request: SpendRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
  }),
  Type.Object({
    kind: Type.Literal("settings_change"),
    request: SettingsChangeRequest,
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
  }),
  Type.Object({
    kind: Type.Literal("payroll_funding"),
    request: PayrollFundingRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
  }),
  Type.Object({
    kind: Type.Literal("reclaim"),
    request: ReclaimRequest,
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
  }),
  Type.Object({
    kind: Type.Literal("reward_funding"),
    request: RewardFundingRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
  }),  Type.Object({
    kind: Type.Literal("swap"),
    request: SwapRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
  }),
]);
export type PreviewTransaction = Static<typeof PreviewTransaction>;

/**
 * Publishing what was reviewed. `previewHash` is the preview's: when the terms changed since
 * (funds, minimum ADA, settings), the answer is PREVIEW_STALE with nothing stored.
 */
export const CreateTransaction = Type.Union([
  Type.Object({
    kind: Type.Literal("spend"),
    request: SpendRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
    previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  }),
  Type.Object({
    kind: Type.Literal("settings_change"),
    request: SettingsChangeRequest,
    approverMemberIds: Type.Array(Uuid, { minItems: 1 }),
    previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  }),
  Type.Object({
    kind: Type.Literal("payroll_funding"),
    request: PayrollFundingRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
    previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  }),
  Type.Object({
    kind: Type.Literal("reclaim"),
    request: ReclaimRequest,
    approverMemberIds: Type.Array(Uuid, { minItems: 1 }),
    previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  }),
  Type.Object({
    kind: Type.Literal("reward_funding"),
    request: RewardFundingRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
    previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  }),  Type.Object({
    kind: Type.Literal("swap"),
    request: SwapRequest,
    approvalMode: Type.Optional(ApprovalMode),
    approverMemberIds: Type.Optional(Type.Array(Uuid, { minItems: 1 })),
    previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  }),
]);
export type CreateTransaction = Static<typeof CreateTransaction>;

/** A UTxO's place on chain. */
export const OutRefView = Type.Object({
  txHash: TxHash,
  outputIndex: Type.Integer({ minimum: 0 }),
});
export type OutRefView = Static<typeof OutRefView>;

/** One approved output, as the signers approve it. */
export const ApprovedOutput = Type.Object({
  address: Address,
  assets: Type.Array(AssetAmount),
  /** `none`, or the inline datum's CBOR. */
  datum: Type.Union([Type.Null(), CborHex]),
  /** Whether it goes back to the treasury (its change). */
  toTreasury: Type.Boolean(),
});
export type ApprovedOutput = Static<typeof ApprovedOutput>;

export const SpendSummary = Type.Object({
  /** Requested assets; present on new responses, absent in legacy records. */
  assets: Type.Optional(Type.Array(AssetAmount, { minItems: 1 })),
  kind: Type.Literal("spend"),
  recipient: Address,
  /** The first requested asset, kept for older clients: read every asset with `spendAssets`. */
  unit: AssetUnit,
  quantity: Quantity,
  /** Lovelace that travels with a token payment, paid by the treasury. "0" for ADA. */
  accompanyingLovelace: Lovelace,
  /** Everything leaving the treasury. */
  treasuryDebit: Type.Array(AssetAmount),
  /** What the selected UTxOs bring back to the treasury. */
  treasuryRemainder: Type.Array(AssetAmount),
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type SpendSummary = Static<typeof SpendSummary>;

/** Normalize persisted v1 summaries without changing their approved outputs or digest. */
export const spendAssets = (summary: SpendSummary): AssetAmount[] =>
  summary.assets ?? [{ unit: summary.unit, quantity: summary.quantity }];

export const SettingsSide = Type.Object({
  signers: Type.Array(SignerRef),
  threshold: Type.Integer({ minimum: 1 }),
  /** Absent in proposals made before spend rules could change. */
  spendRules: Type.Optional(Type.Array(SpendRuleView)),
});
export type SettingsSide = Static<typeof SettingsSide>;

export const SettingsChangeSummary = Type.Object({
  kind: Type.Literal("settings_change"),
  before: SettingsSide,
  after: SettingsSide,
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type SettingsChangeSummary = Static<typeof SettingsChangeSummary>;

/** A Minswap V2 swap as the signers approve it: the quote it was priced at, and the order. */
export const SwapSummary = Type.Object({
  kind: Type.Literal("swap"),
  dex: Type.Literal("minswap_v2"),
  /** The pool UTxO the quote was read from. */
  pool: Type.Object({ txHash: TxHash, outputIndex: Type.Integer({ minimum: 0 }) }),
  unitIn: AssetUnit,
  unitOut: AssetUnit,
  amountIn: Quantity,
  /** What the pool would pay at review time. */
  expectedOut: Quantity,
  /** The least the order accepts; below it Minswap's batcher refunds the order. */
  minimumReceive: Quantity,
  slippageBps: Type.Integer({ minimum: 1 }),
  /** The pool's trading fee for this direction, in basis points. */
  poolFeeBps: Type.Integer({ minimum: 0 }),
  priceImpactBps: Type.Integer({ minimum: 0 }),
  /** Kept by Minswap's batcher. */
  batcherFee: Lovelace,
  /** Travels with the order and comes back with the result. */
  deposit: Lovelace,
  /** The order address the treasury pays. */
  orderAddress: Address,
  /** Khoom's fee; null when the swap carries none, absent on swaps proposed before it existed. */
  khoomFee: Type.Optional(Type.Union([SwapFee, Type.Null()])),
  treasuryDebit: Type.Array(AssetAmount),
  treasuryRemainder: Type.Array(AssetAmount),
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type SwapSummary = Static<typeof SwapSummary>;

/** Kinds without a summary of their own yet (treasury creation, claims). */
export const OtherSummary = Type.Object({
  kind: Type.Union([Type.Literal("account_create"), Type.Literal("claim")]),
  purpose: Type.Union([Type.String(), Type.Null()]),
});
export type OtherSummary = Static<typeof OtherSummary>;

export const ProposalSummary = Type.Union([
  SpendSummary,
  SettingsChangeSummary,
  PayrollFundingSummary,
  ReclaimSummary,
  RewardFundingSummary,
  SwapSummary,
  OtherSummary,
]);
export type ProposalSummary = Static<typeof ProposalSummary>;

/**
 * Where a selected signer stands:
 * - external signers: `waiting_approval`, then `approved`;
 * - Cardano signers: `waiting_transaction` until it is prepared, `waiting_signature`, `signed`.
 */
export const ParticipantState = Type.Union([
  Type.Literal("waiting_participation"),
  Type.Literal("available"),
  Type.Literal("waiting_approval"),
  Type.Literal("approved"),
  Type.Literal("waiting_transaction"),
  Type.Literal("waiting_signature"),
  Type.Literal("signed"),
]);
export type ParticipantState = Static<typeof ParticipantState>;

export const Participant = Type.Object({
  memberId: Uuid,
  displayName: Type.String(),
  chain: Chain,
  key: Type.String({ pattern: "^([0-9a-f]{2})+$" }),
  /** Index in the treasury's signer list. */
  index: Type.Integer({ minimum: 0 }),
  isProposer: Type.Boolean(),
  state: ParticipantState,
});
export type Participant = Static<typeof Participant>;

/** What reviewing a proposal shows. Nothing is stored or reserved. */
export const TransactionPreview = Type.Object({
  approvalMode: Type.Optional(ApprovalMode),
  kind: Type.Union([
    Type.Literal("spend"),
    Type.Literal("settings_change"),
    Type.Literal("payroll_funding"),
    Type.Literal("reclaim"),
    Type.Literal("reward_funding"),
    Type.Literal("swap"),
  ]),
  summary: ProposalSummary,
  /** The approving group: exactly `threshold` signers, the proposer first. */
  participants: Type.Array(Participant),
  /** Every current signer of the treasury, for "Change approvers". */
  eligibleApprovers: Type.Array(SignerRef),
  threshold: Type.Integer({ minimum: 1 }),
  inputs: Type.Array(OutRefView),
  outputs: Type.Array(ApprovedOutput),
  /** What the proposer's wallet pays later, estimated. The exact fee is shown before signing. */
  estimatedFee: Lovelace,
  /** Collateral the proposer's wallet must show; not spent. */
  collateral: Lovelace,
  /** Content hash of what was reviewed; send it back to publish. */
  previewHash: Type.String({ pattern: "^[0-9a-f]{64}$" }),
});
export type TransactionPreview = Static<typeof TransactionPreview>;

/** What the caller is expected to do next, if anything. A hint: every mutation checks again. */
export const MyAction = Type.Union([
  Type.Literal("participate"),
  Type.Literal("approve"),
  Type.Literal("build"),
  Type.Literal("sign"),
  Type.Null(),
]);
export type MyAction = Static<typeof MyAction>;

export const TransactionSummary = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  accountId: Type.Union([Uuid, Type.Null()]),
  kind: TransactionKind,
  status: TransactionStatus,
  phase: TransactionPhase,
  summary: ProposalSummary,
  proposedBy: Type.Union([Type.Object({ memberId: Uuid, displayName: Type.String() }), Type.Null()]),
  createdAt: IsoDateTime,
  /** An unbuilt proposal expires then. */
  proposalExpiresAt: Type.Union([IsoDateTime, Type.Null()]),
  /** The final transaction's validity limit, as encoded in it. */
  validUntil: Type.Union([IsoDateTime, Type.Null()]),
  /** Verified approvals of the treasury's signers (external approvals + Cardano witnesses). */
  approvals: Type.Object({
    collected: Type.Integer({ minimum: 0 }),
    required: Type.Integer({ minimum: 0 }),
  }),
  myAction: MyAction,
  txHash: Type.Union([TxHash, Type.Null()]),
  /** Why it failed or expired, or the last submit error while it is retried. */
  error: Type.Union([Type.Object({ code: Type.String(), message: Type.String() }), Type.Null()]),
});
export type TransactionSummary = Static<typeof TransactionSummary>;

export const MissingKey = Type.Object({
  keyHash: Hash28,
  /** Why the body needs it, as the builder names it (for example "signer"). */
  roles: Type.Array(Type.String()),
});
export type MissingKey = Static<typeof MissingKey>;

/** The final transaction, once prepared. */
export const BuiltTransactionView = Type.Object({
  /** What `signTx(cbor, true)` signs. */
  cbor: CborHex,
  txHash: TxHash,
  /** Exact fee, paid by the proposer's wallet. */
  fee: Lovelace,
  validUntil: Type.Union([IsoDateTime, Type.Null()]),
  /** Every key that must witness the body. */
  requiredKeys: Type.Array(Hash28),
  /** Those not collected yet. */
  missingKeys: Type.Array(MissingKey),
  /** Whether the backend has everything it needs to submit. */
  canSubmit: Type.Boolean(),
});
export type BuiltTransactionView = Static<typeof BuiltTransactionView>;

export const TransactionDetail = Type.Evaluate(
  Type.Intersect([
    TransactionSummary,
    Type.Object({
      approvalMode: Type.Optional(ApprovalMode),
      participationMessage: Type.Optional(Type.Union([Type.String(), Type.Null()])),
      /** Selected participants (including proposer), distinct from actual approvals. */
      participation: Type.Optional(Type.Object({ collected: Type.Integer(), required: Type.Integer() })),
      participants: Type.Array(Participant),
      /** Every current signer of the treasury, selected or not. */
      treasurySigners: Type.Array(SignerRef),
      threshold: Type.Integer({ minimum: 1 }),
      /** What external signers sign, lowercase hex; null for kinds without one. */
      digest: Type.Union([Type.String({ pattern: "^[0-9a-f]{64}$" }), Type.Null()]),
      /** The exact text a wallet signs: the digest as 64 uppercase hex characters. */
      approvalMessage: Type.Union([Type.String({ pattern: "^[0-9A-F]{64}$" }), Type.Null()]),
      inputs: Type.Array(OutRefView),
      outputs: Type.Array(ApprovedOutput),
      settingsRef: Type.Union([OutRefView, Type.Null()]),
      built: Type.Union([BuiltTransactionView, Type.Null()]),
      /**
       * Compatibility with the creation flow: the body to sign, the keys it needs, how many
       * Cardano witnesses are in. For a proposal use `built`, `participants` and `approvals`.
       */
      unsignedCbor: Type.Union([CborHex, Type.Null()]),
      requiredCardanoSigners: Type.Array(Hash28),
      collected: Type.Integer({ minimum: 0 }),
    }),
  ]),
);
export type TransactionDetail = Static<typeof TransactionDetail>;

/**
 * An external signer's approval: what the wallet returned for `approvalMessage`
 * (`personal_sign` 0x-hex on Ethereum, BIP-137 base64 on Bitcoin). The backend resolves the
 * signer and the digest from the caller and the proposal.
 */
export const AddApproval = Type.Object({
  signature: Type.String({ minLength: 1, maxLength: 200 }),
});
export type AddApproval = Static<typeof AddApproval>;

export const AddParticipation = Type.Object({ proof: SignedProof });
export type AddParticipation = Static<typeof AddParticipation>;

/** The proposer's wallet, freshly read: it pays the fee and shows the collateral. */
export const BuildTransaction = Type.Object({
  wallet: WalletContext,
});
export type BuildTransaction = Static<typeof BuildTransaction>;

export const TransactionFilter = Type.Union([
  Type.Literal("pending"),
  Type.Literal("history"),
  Type.Literal("all"),
]);
export type TransactionFilter = Static<typeof TransactionFilter>;

export const TransactionListQuery = Type.Object({
  filter: Type.Optional(TransactionFilter),
  /** `nextCursor` of the previous page. */
  cursor: Type.Optional(Type.String({ maxLength: 200 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
});
export type TransactionListQuery = Static<typeof TransactionListQuery>;

export const TransactionList = Type.Object({
  items: Type.Array(TransactionSummary),
  nextCursor: Type.Union([Type.String(), Type.Null()]),
  /** Pending transactions of the treasury, whatever the filter. */
  pendingCount: Type.Integer({ minimum: 0 }),
});
export type TransactionList = Static<typeof TransactionList>;
