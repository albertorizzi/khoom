// Postgres schema. The API shapes live in @khoom/model; this is storage only.
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const chain = pgEnum("chain", ["cardano", "ethereum", "bitcoin"]);
export const pendingTxStatus = pgEnum("pending_tx_status", [
  "collecting",
  "ready",
  "submitted",
  "confirmed",
  "expired",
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
  treasuryAddress: text("treasury_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Someone in an organization. The three roles are independent flags: an admin who does not
 * sign, or an outside signer who does not run the app, are both valid (PRD §10.1).
 * `user_id` is null until the invitation is accepted.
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
    address: text("address").notNull(),
    paymentKeyHash: text("payment_key_hash").notNull(),
    twitter: text("twitter"),
    discord: text("discord"),
  },
  (t) => [unique("members_org_user").on(t.organizationId, t.userId)],
);

// -------------------------------------------------------------- transactions

export const pendingTransactions = pgTable("pending_transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  txCbor: text("tx_cbor").notNull(),
  txHash: text("tx_hash").notNull().unique(),
  requiredSigners: jsonb("required_signers").$type<string[]>().notNull(),
  threshold: integer("threshold").notNull(),
  status: pendingTxStatus("status").notNull().default("collecting"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const signatures = pgTable("signatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  pendingTransactionId: uuid("pending_transaction_id")
    .notNull()
    .references(() => pendingTransactions.id, { onDelete: "cascade" }),
  signerKeyHash: text("signer_key_hash").notNull(),
  witness: text("witness").notNull(),
  signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
});
