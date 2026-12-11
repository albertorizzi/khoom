CREATE TABLE "reward_drops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"label" text NOT NULL,
	"unit" text NOT NULL,
	"schedule" jsonb NOT NULL,
	"recipient_count" integer NOT NULL,
	"total" numeric(30, 0) NOT NULL,
	"funding_transaction_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reward_drops_funding_transaction_id_unique" UNIQUE("funding_transaction_id")
);
--> statement-breakpoint
ALTER TABLE "payrolls" ADD COLUMN "drop_id" uuid;--> statement-breakpoint
ALTER TABLE "reward_drops" ADD CONSTRAINT "reward_drops_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_drops" ADD CONSTRAINT "reward_drops_funding_transaction_id_transactions_id_fk" FOREIGN KEY ("funding_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payrolls" ADD CONSTRAINT "payrolls_drop_id_reward_drops_id_fk" FOREIGN KEY ("drop_id") REFERENCES "public"."reward_drops"("id") ON DELETE no action ON UPDATE no action;