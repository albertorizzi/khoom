// Postgres schema. The API shapes live in @khoom/model; this is storage only.
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const chain = pgEnum("chain", ["cardano", "ethereum", "bitcoin"]);
export const invitationStatus = pgEnum("invitation_status", [
  "pending",
  "accepted",
  "declined",
  "revoked",
]);
export const accountStatus = pgEnum("account_status", ["creating", "active", "failed"]);
export const transactionKind = pgEnum("transaction_kind", [
  "account_create",
  "spend",
  "settings_change",
  "payroll_funding",
  "reward_funding",
  "swap",
  "claim",
  "reclaim",
]);
export const transactionStatus = pgEnum("transaction_status", [
  "awaiting_approvals",
  "awaiting_signatures",
  "submitted",
  "confirmed",
  "failed",
  "expired",
]);
export const signatureKind = pgEnum("signature_kind", [
  "external",
  "cardano_witness",
  "cardano_intent",
]);

// ------------------------------------------------------------------ identity

/**
 * A person, with no attribute of their own: everything we know about them is the wallets
 * they proved they control. The backend holds no keys and no passwords.
 */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A wallet a user signed in with. `key` is what the chain identifies the signer by, and
 * what `smart_account` lists: the payment key hash on Cardano, the 33-byte compressed
 * public key on Ethereum and Bitcoin, recovered from the sign-in signature.
 */
export const userWallets = pgTable(
  "user_wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chain: chain("chain").notNull(),
    address: text("address").notNull(),
    key: text("key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One key belongs to one user: a wallet cannot sign in as two people.
    unique("user_wallets_chain_key").on(t.chain, t.key),
    index("user_wallets_user_idx").on(t.userId),
  ],
);

/**
 * A message handed out to be signed, good once and for five minutes. `used_at` is set in
 * the same statement that reads it, so two verifies of one challenge cannot both pass.
 */
export const authChallenges = pgTable("auth_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  chain: chain("chain").notNull(),
  address: text("address").notNull(),
  nonce: text("nonce").notNull(),
  message: text("message").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A session cookie. Only the SHA-256 of the token is stored: the cookie is the secret. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

// -------------------------------------------------------------- organizations

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Someone in an organization: its creator, or a user who accepted an invitation. The three
 * roles are independent flags: an admin who does not sign, or an outside signer who does not
 * run the app, are both valid (PRD §10.1). This is the team registry of
 * `spec/payroll-backend.sql`, scoped to an organization: `signer_type` and `signer_key` are
 * what `smart_account` lists, `payout_address` is where payroll pays.
 */
export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    isSigner: boolean("is_signer").notNull().default(false),
    isEmployee: boolean("is_employee").notNull().default(false),
    /** Set for signers: the payment key hash on Cardano, the public key on Ethereum/Bitcoin. */
    signerType: chain("signer_type"),
    signerKey: text("signer_key"),
    /** Set for employees: a Cardano address with a payment key. */
    payoutAddress: text("payout_address"),
    salaryUnit: text("salary_unit"),
    salaryQuantity: numeric("salary_quantity"),
    twitter: text("twitter"),
    discord: text("discord"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("members_org_user").on(t.organizationId, t.userId),
    // One key signs once per treasury.
    unique("members_org_signer").on(t.organizationId, t.signerType, t.signerKey),
  ],
);

/**
 * An admin's invitation of a wallet. `match_key` is what an invitee's wallet must have: the
 * payment key hash of a Cardano address (so any address of the same key matches), the
 * lowercase address on Ethereum, canonical address on Bitcoin. Accepting turns it into a `members` row; a signer's
 * acceptance signature is kept.
 */
export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    chain: chain("chain").notNull(),
    address: text("address").notNull(),
    matchKey: text("match_key").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    isSigner: boolean("is_signer").notNull(),
    isEmployee: boolean("is_employee").notNull(),
    displayName: text("display_name").notNull(),
    twitter: text("twitter"),
    discord: text("discord"),
    salaryUnit: text("salary_unit"),
    salaryQuantity: numeric("salary_quantity"),
    status: invitationStatus("status").notNull().default("pending"),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    acceptanceSignature: jsonb("acceptance_signature"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    // One open invitation per wallet and organization.
    uniqueIndex("invitations_pending_wallet")
      .on(t.organizationId, t.chain, t.matchKey)
      .where(sql`${t.status} = 'pending'`),
    index("invitations_wallet_idx").on(t.chain, t.matchKey),
  ],
);

// ------------------------------------------------------------------ treasuries

/**
 * A treasury: one `smart_account`. An organization can have several, each with its own
 * signers and threshold. `settings` holds the ordered signers, the threshold and the spend
 * rules; the order is fixed at creation and never recomputed from `members`, because witness
 * indices point into it. `parameters` is the seed output reference the script is built from.
 */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("smart_account"),
    parameters: jsonb("parameters").notNull(),
    settings: jsonb("settings").notNull(),
    scriptHash: text("script_hash").notNull().unique(),
    address: text("address").notNull().unique(),
    stake: text("stake").notNull().default("self"),
    network: text("network").notNull(),
    status: accountStatus("status").notNull().default("creating"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("accounts_organization_idx").on(t.organizationId, t.status),
    check("accounts_kind_check", sql`${t.kind} = 'smart_account'`),
  ],
);

/** The members that sign for a treasury, at their place in its signer list. */
export const accountMembers = pgTable(
  "account_members",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    signerIndex: integer("signer_index").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.memberId] }),
    unique("account_members_index").on(t.accountId, t.signerIndex),
    index("account_members_member_idx").on(t.memberId),
  ],
);

// -------------------------------------------------------------- transactions

/**
 * Every treasury transaction: built unsigned by the backend, signed by the members, then
 * submitted. `digest` is what external signers sign; `intent` is what the transaction does.
 */
export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    // Every kind belongs to an account except `claim`, the beneficiary's own transaction
    // (enforced by `transactions_account_check`). An `account_create` row is inserted after
    // its account, in the same database transaction. RESTRICT: the audit trail of on-chain
    // transactions must not vanish with an account.
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "restrict" }),
    kind: transactionKind("kind").notNull(),
    status: transactionStatus("status").notNull().default("awaiting_signatures"),
    digest: text("digest"),
    intent: jsonb("intent").notNull(),
    /** Null for a proposal whose final transaction is not built yet (`awaiting_approvals`). */
    unsignedCbor: text("unsigned_cbor"),
    /**
     * The built transaction as the builder stores it (JSON of Mesh's `BuiltTx`): the body, what
     * it spends, and the witnesses collected so far. Witnesses are added to it and it is
     * submitted from it, never rebuilt.
     */
    builtRecord: text("built_record"),
    /** Key hashes that must witness the body, fixed when it is built. */
    requiredSigners: jsonb("required_signers").$type<string[]>().notNull().default([]),
    /**
     * For a proposal, the treasury's threshold (M); for a creation, how many keys must sign it.
     */
    threshold: integer("threshold").notNull().default(1),
    /**
     * What the final build fixed, beside the record: fee, the payer's inputs, the validity slot,
     * the account keys that sign. Null until the proposal is built.
     */
    build: jsonb("build"),
    /** An unbuilt proposal stops being usable then. */
    proposalExpiresAt: timestamp("proposal_expires_at", { withTimezone: true }),
    /** The final transaction's validity limit, as encoded in its body. */
    validUntil: timestamp("valid_until", { withTimezone: true }),
    /** Why it failed or expired, for the dApp to switch on (`INPUTS_SPENT`, `DISCARDED`…). */
    errorCode: text("error_code"),
    txHash: text("tx_hash"),
    proposedBy: uuid("proposed_by").references(() => users.id, { onDelete: "set null" }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [
    index("transactions_organization_idx").on(t.organizationId, t.status),
    index("transactions_account_idx").on(t.accountId, t.status),
    index("transactions_tx_hash_idx").on(t.txHash),
    check("transactions_account_check", sql`${t.kind} = 'claim' OR ${t.accountId} IS NOT NULL`),
    // An unbuilt proposal has a digest and no body yet; a transaction being signed or sent has
    // its body. Compared as text: the enum value is added in the same migration.
    check(
      "transactions_shape_check",
      sql`(${t.status}::text <> 'awaiting_approvals' OR (${t.digest} IS NOT NULL AND ${t.unsignedCbor} IS NULL AND ${t.builtRecord} IS NULL))
        AND (${t.status}::text NOT IN ('awaiting_signatures', 'submitted', 'confirmed') OR ${t.unsignedCbor} IS NOT NULL)`,
    ),
  ],
);

/** A signature collected for a transaction: one per member and kind. */
export const transactionSignatures = pgTable(
  "transaction_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Null for the witness of a drop's claimant, who need not be a member: `user_id` says who. */
    memberId: uuid("member_id").references(() => members.id, { onDelete: "cascade" }),
    kind: signatureKind("kind").notNull(),
    signature: text("signature").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("transaction_signatures_signer").on(t.transactionId, t.memberId, t.kind)],
);

/**
 * The external approvals of a pending proposal: the working set (`spec/payroll-backend.sql`),
 * one per signer index and digest. Removed when the proposal ends; the permanent evidence is in
 * `transaction_signatures`.
 */
export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    digest: text("digest").notNull(),
    /** Index in the treasury's signer list, as in the `Execute` redeemer. */
    signerIndex: integer("signer_index").notNull(),
    chain: chain("chain").notNull(),
    /** 64-byte r‖s, low S, hex: what the redeemer carries. */
    signature: text("signature").notNull(),
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("approvals_digest_signer").on(t.digest, t.signerIndex),
    index("approvals_transaction_idx").on(t.transactionId),
  ],
);

/**
 * The UTxOs a pending transaction spends, as `txHash#index`. The primary key is what stops
 * two proposals from spending the same one.
 */
export const reservedUtxos = pgTable(
  "reserved_utxos",
  {
    utxo: text("utxo").primaryKey(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
  },
  (t) => [index("reserved_utxos_transaction_idx").on(t.transactionId)],
);

/*
 * Payroll (`spec/payroll-backend.sql`). One row per payroll UTxO chain: a funding run creates
 * one per month. `payroll_leaves`, `payroll_events` and `payroll_removed_leaves` are the history
 * the tries are rebuilt from: triggers in the migration refuse any UPDATE or DELETE on them, so
 * their foreign keys never cascade.
 */

/**
 * A reward drop (docs/REWARDS-PLAN.md): one confirmed `reward_funding` and the payrolls it
 * created, one per unlock date and shard. Written when the funding confirms, never changed.
 */
export const rewardDrops = pgTable("reward_drops", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id),
  label: text("label").notNull(),
  unit: text("unit").notNull(),
  /** `{ firstUnlock, unlocks, everyMonths }`. */
  schedule: jsonb("schedule").notNull(),
  recipientCount: integer("recipient_count").notNull(),
  /** Every recipient's amount together, in `unit`. */
  total: numeric("total", { precision: 30, scale: 0 }).notNull(),
  fundingTransactionId: uuid("funding_transaction_id")
    .notNull()
    .unique()
    .references(() => transactions.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const payrolls = pgTable(
  "payrolls",
  {
    /** `<txHash>#<index>` of the UTxO the funding created. */
    id: text("id").primaryKey(),
    /** The treasury that funded it and may reclaim it; its organization owns the payroll. */
    ownerAccount: uuid("owner_account").references(() => accounts.id),
    ownerAddress: text("owner_address").notNull(),
    /** Payroll script + the treasury's script as stake credential, bech32. */
    address: text("address").notNull(),
    /** Both empty for ADA. */
    policyId: text("policy_id").notNull(),
    assetName: text("asset_name").notNull(),
    /** POSIX ms. */
    claimAfter: bigint("claim_after", { mode: "bigint" }).notNull(),
    initialRoot: text("initial_root").notNull(),
    /** Assets locked at creation, payouts plus the deposit. */
    lockedValue: jsonb("locked_value").notNull(),
    label: text("label"),
    shard: integer("shard"),
    /** Derived from the events, kept for queries. */
    status: text("status").notNull(),
    /** `<txHash>#<index>`, null once emptied or reclaimed. */
    liveUtxo: text("live_utxo"),
    currentRoot: text("current_root").notNull(),
    /**
     * Why the follower could not record what spent the live UTxO, when it could not: claims and
     * reclaims through Khoom stop until someone looks. Null while history and chain agree.
     */
    outOfSync: text("out_of_sync"),
    /** The drop it belongs to; null for a payroll run's month. */
    dropId: uuid("drop_id").references(() => rewardDrops.id),
  },
  (t) => [
    check("payrolls_status_check", sql`${t.status} IN ('open', 'emptied', 'reclaimed')`),
    index("payrolls_by_live_utxo").on(t.liveUtxo),
  ],
);

/** APPEND-ONLY. The leaves at creation. */
export const payrollLeaves = pgTable(
  "payroll_leaves",
  {
    payrollId: text("payroll_id")
      .notNull()
      .references(() => payrolls.id),
    /** cbor(Address) hex: the trie key. */
    beneficiary: text("beneficiary").notNull(),
    beneficiaryBech32: text("beneficiary_bech32").notNull(),
    amount: numeric("amount", { precision: 30, scale: 0 }).notNull(),
    memberId: uuid("member_id").references(() => members.id),
    /**
     * The payment key hash of the address, null for a script address: a drop's leaf has no
     * member, and is claimed by a wallet of this key. Null in leaves recorded before drops.
     */
    paymentKey: text("payment_key"),
  },
  (t) => [
    primaryKey({ columns: [t.payrollId, t.beneficiary] }),
    check("payroll_leaves_amount_check", sql`${t.amount} > 0`),
    index("payroll_leaves_by_member").on(t.memberId),
    index("payroll_leaves_by_payment_key").on(t.paymentKey),
  ],
);

/** APPEND-ONLY. Every event, in order; `body` is what `PayrollStore.fromEvents` replays. */
export const payrollEvents = pgTable(
  "payroll_events",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    payrollId: text("payroll_id")
      .notNull()
      .references(() => payrolls.id),
    kind: text("kind").notNull(),
    txHash: text("tx_hash").notNull(),
    /** Null for `created`. */
    spentUtxo: text("spent_utxo"),
    /** The continuing UTxO, null once closed. */
    nextUtxo: text("next_utxo"),
    rootAfter: text("root_after"),
    blockSlot: bigint("block_slot", { mode: "number" }),
    blockHash: text("block_hash"),
    body: jsonb("body").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("payroll_events_kind_check", sql`${t.kind} IN ('created', 'claimed', 'reclaimed')`),
    unique("payroll_events_tx_payroll").on(t.txHash, t.payrollId),
    index("payroll_events_by_payroll").on(t.payrollId, t.seq),
  ],
);

/** APPEND-ONLY. Every leaf a claim removed: what proving the remaining leaves needs. */
export const payrollRemovedLeaves = pgTable(
  "payroll_removed_leaves",
  {
    payrollId: text("payroll_id").notNull(),
    beneficiary: text("beneficiary").notNull(),
    amount: numeric("amount", { precision: 30, scale: 0 }).notNull(),
    eventSeq: bigint("event_seq", { mode: "number" })
      .notNull()
      .references(() => payrollEvents.seq),
    txHash: text("tx_hash").notNull(),
    rootAfter: text("root_after").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.payrollId, t.beneficiary] }),
    foreignKey({
      name: "payroll_removed_leaves_leaf_fk",
      columns: [t.payrollId, t.beneficiary],
      foreignColumns: [payrollLeaves.payrollId, payrollLeaves.beneficiary],
    }),
  ],
);
