// Postgres schema. The API shapes live in @khoom/model; this is storage only.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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
export const signatureKind = pgEnum("signature_kind", ["external", "cardano_witness"]);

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
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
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
