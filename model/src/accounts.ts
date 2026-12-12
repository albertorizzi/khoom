// A treasury: one `smart_account` of an organization. An organization can have several,
// each with its own name, signers and threshold.
//   GET   /api/organizations/:id/accounts          → TreasuryAccount[]            (members)
//   POST  /api/organizations/:id/accounts/preview  PreviewAccount → AccountPreview (admins)
//   POST  /api/organizations/:id/accounts          CreateAccount → CreatedAccount (admins)
//   GET   /api/accounts/:accountId                 → TreasuryAccount              (members)
//   GET   /api/accounts/:accountId/balance         → AccountBalance               (members)
//   PATCH /api/accounts/:accountId                 UpdateAccount → TreasuryAccount (admins)
//   DELETE /api/accounts/:accountId                → 204, unsigned drafts only (admins)
import { type Static, Type } from "typebox";
import { Chain } from "./auth.ts";
import {
  Address,
  AssetUnit,
  Hash28,
  IsoDateTime,
  Lovelace,
  Network,
  Quantity,
  TxHash,
  Uuid,
} from "./common.ts";
import { UnsignedTransaction, WalletContext } from "./transactions.ts";

/** Who receives the treasury's staking rewards. Only `self` exists for now. */
export const AccountStake = Type.Literal("self");
export type AccountStake = Static<typeof AccountStake>;

export const AccountStatus = Type.Union([
  Type.Literal("creating"),
  Type.Literal("active"),
  Type.Literal("failed"),
]);
export type AccountStatus = Static<typeof AccountStatus>;

/** One signer of a treasury at its place in the on-chain list: witness indices point into it. */
export const SignerRef = Type.Object({
  memberId: Uuid,
  displayName: Type.String(),
  chain: Chain,
  /** Payment key hash on Cardano, 33-byte compressed public key on Ethereum and Bitcoin. */
  key: Type.String({ pattern: "^([0-9a-f]{2})+$" }),
  /** Position in the signer list, fixed at creation. */
  index: Type.Integer({ minimum: 0 }),
});
export type SignerRef = Static<typeof SignerRef>;

/**
 * A spend rule to attach to a treasury, at creation or in a settings change. Every payment from
 * the treasury must pass each of its rules on chain; a treasury has at most one of each kind.
 * - `unlock_after`: funds move only from `unlockAt` on.
 * - `spend_limit`: at most `lovelace` leaves the treasury in one transaction and, with `unit`
 *   (a token, never `lovelace`), at most `quantity` of that token. The lovelace cap also covers
 *   the ADA that goes with a token payment.
 */
export const SpendRuleSpec = Type.Union([
  Type.Object({
    kind: Type.Literal("unlock_after"),
    unlockAt: IsoDateTime,
  }),
  Type.Object({
    kind: Type.Literal("spend_limit"),
    lovelace: Lovelace,
    unit: Type.Optional(AssetUnit),
    quantity: Type.Optional(Quantity),
  }),
]);
export type SpendRuleSpec = Static<typeof SpendRuleSpec>;

/**
 * A spend rule of a treasury as it is on chain, decoded, with its script hash. `unknown`: a
 * rule Khoom cannot read (another script, or a configuration its script cannot read); Khoom
 * then refuses to build payments from the treasury.
 */
export const SpendRuleView = Type.Union([
  Type.Object({
    kind: Type.Literal("unlock_after"),
    script: Hash28,
    unlockAt: IsoDateTime,
  }),
  Type.Object({
    kind: Type.Literal("spend_limit"),
    script: Hash28,
    lovelace: Lovelace,
    unit: Type.Union([AssetUnit, Type.Null()]),
    quantity: Type.Union([Quantity, Type.Null()]),
  }),
  Type.Object({
    kind: Type.Literal("unknown"),
    script: Hash28,
    /** The configuration's CBOR. */
    config: Type.String({ pattern: "^([0-9a-f]{2})*$" }),
  }),
]);
export type SpendRuleView = Static<typeof SpendRuleView>;

export const AccountSettingsView = Type.Object({
  signers: Type.Array(SignerRef),
  threshold: Type.Integer({ minimum: 1 }),
  /** The treasury's spend rules, in their on-chain order. */
  spendRules: Type.Array(SpendRuleView),
});
export type AccountSettingsView = Static<typeof AccountSettingsView>;

export const TreasuryAccount = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  name: Type.String({ minLength: 1 }),
  address: Address,
  scriptHash: Hash28,
  stake: AccountStake,
  network: Network,
  settings: AccountSettingsView,
  status: AccountStatus,
  /** The creation transaction, once built. */
  txHash: Type.Union([TxHash, Type.Null()]),
  /**
   * The id of the `account_create` transaction (`GET /api/transactions/:id`), so a page can
   * follow a creation after a reload. Null only for a treasury with no creation on record.
   */
  creationTransactionId: Type.Union([Uuid, Type.Null()]),
  createdAt: IsoDateTime,
});
export type TreasuryAccount = Static<typeof TreasuryAccount>;

/** An amount of one asset. */
export const AssetAmount = Type.Object({ unit: AssetUnit, quantity: Quantity });
export type AssetAmount = Static<typeof AssetAmount>;

/** One UTxO at a treasury's address. */
export const AccountUtxo = Type.Object({
  txHash: TxHash,
  outputIndex: Type.Integer({ minimum: 0 }),
  lovelace: Lovelace,
  /** Every asset it holds, lovelace first, in the shape of `AccountBalance.assets`. */
  assets: Type.Array(AssetAmount),
  /** Whether it holds the treasury's settings NFT: that one is never spent as funds. */
  holdsSettings: Type.Boolean(),
  /** The pending transaction that will spend it whole, if any. */
  reservedByTransactionId: Type.Union([Uuid, Type.Null()]),
});
export type AccountUtxo = Static<typeof AccountUtxo>;

export const AccountBalance = Type.Object({
  /** Everything at the address, the settings NFT and its ADA included. */
  assets: Type.Array(AssetAmount),
  /** What a new payment can use: no settings UTxO, no reserved UTxO. */
  availableAssets: Type.Array(AssetAmount),
  /** Held whole by pending transactions, until they confirm, fail or expire. */
  reservedAssets: Type.Array(AssetAmount),
  /** What the settings UTxO holds (the NFT and its min-ADA): never payment funds. */
  settingsAssets: Type.Array(AssetAmount),
  utxoCount: Type.Integer({ minimum: 0 }),
  utxos: Type.Array(AccountUtxo),
});
export type AccountBalance = Static<typeof AccountBalance>;

/** What creating a treasury would cost the wallet, in lovelace. Nothing is stored. */
export const AccountCost = Type.Object({
  /** Min-ADA locked with the settings NFT. */
  settingsOutput: Lovelace,
  /** Stake key deposit, refundable. */
  stakeDeposit: Lovelace,
  estimatedFee: Lovelace,
  /** Collateral the wallet must show; it is not spent. */
  collateral: Lovelace,
  /** What the wallet must hold in total. */
  total: Lovelace,
});
export type AccountCost = Static<typeof AccountCost>;

export const AccountPreview = Type.Object({
  signers: Type.Array(SignerRef),
  threshold: Type.Integer({ minimum: 1 }),
  spendRules: Type.Array(SpendRuleView),
  cost: AccountCost,
});
export type AccountPreview = Static<typeof AccountPreview>;

/** The part of a creation that decides the signers and the cost. Preview takes this, no wallet. */
export const PreviewAccount = Type.Object({
  signerMemberIds: Type.Array(Uuid, { minItems: 1 }),
  threshold: Type.Integer({ minimum: 1 }),
  stake: AccountStake,
  /** Spend rules from the start; none when left out. */
  spendRules: Type.Optional(Type.Array(SpendRuleSpec, { maxItems: 2 })),
});
export type PreviewAccount = Static<typeof PreviewAccount>;

export const CreateAccount = Type.Evaluate(
  Type.Intersect([
    PreviewAccount,
    Type.Object({
      name: Type.String({ minLength: 1, maxLength: 80 }),
      /** The creator's wallet, as the dApp sends it with every build request. */
      wallet: WalletContext,
    }),
  ]),
);
export type CreateAccount = Static<typeof CreateAccount>;

/** The new treasury and the unsigned transaction that creates it. */
export const CreatedAccount = Type.Object({
  account: TreasuryAccount,
  transaction: UnsignedTransaction,
});
export type CreatedAccount = Static<typeof CreatedAccount>;

/** Only the name is editable: it is off-chain, so no approval. */
export const UpdateAccount = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 80 }),
});
export type UpdateAccount = Static<typeof UpdateAccount>;

/**
 * How a token's amounts are written: `decimals` places after the point, so `50000000` with 6
 * reads 50. `source` says who vouches for it: ADA itself, the token's CIP-68 reference datum
 * (on chain), the CIP-26 token registry (off chain), or nobody, and then `decimals` is 0 and
 * amounts are base units.
 */
export const AssetInfo = Type.Object({
  unit: AssetUnit,
  decimals: Type.Integer({ minimum: 0, maximum: 19 }),
  /** The ticker the token declares, if any ("tUSDM"). */
  ticker: Type.Union([Type.String(), Type.Null()]),
  source: Type.Union([
    Type.Literal("ada"),
    Type.Literal("cip68"),
    Type.Literal("registry"),
    Type.Literal("none"),
  ]),
});
export type AssetInfo = Static<typeof AssetInfo>;
