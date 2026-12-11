ALTER TYPE "public"."transaction_status" ADD VALUE 'awaiting_approvals' BEFORE 'awaiting_signatures';--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"signer_index" integer NOT NULL,
	"chain" "chain" NOT NULL,
	"signature" text NOT NULL,
	"member_id" uuid,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_digest_signer" UNIQUE("digest","signer_index")
);
--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "unsigned_cbor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "build" jsonb;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "proposal_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "valid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "error_code" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_transaction_idx" ON "approvals" USING btree ("transaction_id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_shape_check" CHECK (("transactions"."status"::text <> 'awaiting_approvals' OR ("transactions"."digest" IS NOT NULL AND "transactions"."unsigned_cbor" IS NULL AND "transactions"."built_record" IS NULL))
        AND ("transactions"."status"::text NOT IN ('awaiting_signatures', 'submitted', 'confirmed') OR "transactions"."unsigned_cbor" IS NOT NULL));