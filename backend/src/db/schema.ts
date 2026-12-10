// Postgres schema. The API shapes live in @khoom/model; this is storage only.
import { integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const memberRole = pgEnum("member_role", ["signer", "employee"]);
export const pendingTxStatus = pgEnum("pending_tx_status", [
  "collecting",
  "ready",
  "submitted",
  "confirmed",
  "expired",
]);

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  treasuryAddress: text("treasury_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const members = pgTable("members", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  role: memberRole("role").notNull(),
  address: text("address").notNull(),
  paymentKeyHash: text("payment_key_hash").notNull(),
  twitter: text("twitter"),
  discord: text("discord"),
});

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
