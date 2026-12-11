DROP TABLE "pending_transactions" CASCADE;--> statement-breakpoint
DROP TABLE "signatures" CASCADE;--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN "treasury_address";--> statement-breakpoint
DROP TYPE "public"."pending_tx_status";
--> statement-breakpoint
CREATE TYPE "public"."account_status" AS ENUM('creating', 'active', 'failed');--> statement-breakpoint
CREATE TYPE "public"."signature_kind" AS ENUM('external', 'cardano_witness');--> statement-breakpoint
CREATE TYPE "public"."transaction_kind" AS ENUM('account_create', 'spend', 'settings_change', 'payroll_funding', 'reward_funding', 'swap', 'claim', 'reclaim');--> statement-breakpoint
CREATE TYPE "public"."transaction_status" AS ENUM('awaiting_signatures', 'submitted', 'confirmed', 'failed', 'expired');--> statement-breakpoint
CREATE TABLE "account_members" (
	"account_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"signer_index" integer NOT NULL,
	CONSTRAINT "account_members_account_id_member_id_pk" PRIMARY KEY("account_id","member_id"),
	CONSTRAINT "account_members_index" UNIQUE("account_id","signer_index")
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'smart_account' NOT NULL,
	"parameters" jsonb NOT NULL,
	"settings" jsonb NOT NULL,
	"script_hash" text NOT NULL,
	"address" text NOT NULL,
	"stake" text DEFAULT 'self' NOT NULL,
	"network" text NOT NULL,
	"status" "account_status" DEFAULT 'creating' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_script_hash_unique" UNIQUE("script_hash"),
	CONSTRAINT "accounts_address_unique" UNIQUE("address"),
	CONSTRAINT "accounts_kind_check" CHECK ("accounts"."kind" = 'smart_account')
);
--> statement-breakpoint
CREATE TABLE "reserved_utxos" (
	"utxo" text PRIMARY KEY NOT NULL,
	"transaction_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transaction_signatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"user_id" uuid,
	"member_id" uuid NOT NULL,
	"kind" "signature_kind" NOT NULL,
	"signature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_signatures_signer" UNIQUE("transaction_id","member_id","kind")
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid,
	"kind" "transaction_kind" NOT NULL,
	"status" "transaction_status" DEFAULT 'awaiting_signatures' NOT NULL,
	"digest" text,
	"intent" jsonb NOT NULL,
	"unsigned_cbor" text NOT NULL,
	"tx_hash" text,
	"proposed_by" uuid,
	"submitted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "transactions_account_check" CHECK ("transactions"."kind" = 'claim' OR "transactions"."account_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reserved_utxos" ADD CONSTRAINT "reserved_utxos_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_signatures" ADD CONSTRAINT "transaction_signatures_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_signatures" ADD CONSTRAINT "transaction_signatures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_signatures" ADD CONSTRAINT "transaction_signatures_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_organization_idx" ON "accounts" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "transactions_organization_idx" ON "transactions" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "transactions_account_idx" ON "transactions" USING btree ("account_id","status");--> statement-breakpoint
CREATE INDEX "transactions_tx_hash_idx" ON "transactions" USING btree ("tx_hash");--> statement-breakpoint
CREATE INDEX "account_members_member_idx" ON "account_members" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "reserved_utxos_transaction_idx" ON "reserved_utxos" USING btree ("transaction_id");