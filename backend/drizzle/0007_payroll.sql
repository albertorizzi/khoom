CREATE TABLE "payroll_events" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"payroll_id" text NOT NULL,
	"kind" text NOT NULL,
	"tx_hash" text NOT NULL,
	"spent_utxo" text,
	"next_utxo" text,
	"root_after" text,
	"block_slot" bigint,
	"block_hash" text,
	"body" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_events_tx_payroll" UNIQUE("tx_hash","payroll_id"),
	CONSTRAINT "payroll_events_kind_check" CHECK ("payroll_events"."kind" IN ('created', 'claimed', 'reclaimed'))
);
--> statement-breakpoint
CREATE TABLE "payroll_leaves" (
	"payroll_id" text NOT NULL,
	"beneficiary" text NOT NULL,
	"beneficiary_bech32" text NOT NULL,
	"amount" numeric(30, 0) NOT NULL,
	"member_id" uuid,
	CONSTRAINT "payroll_leaves_payroll_id_beneficiary_pk" PRIMARY KEY("payroll_id","beneficiary"),
	CONSTRAINT "payroll_leaves_amount_check" CHECK ("payroll_leaves"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "payroll_removed_leaves" (
	"payroll_id" text NOT NULL,
	"beneficiary" text NOT NULL,
	"amount" numeric(30, 0) NOT NULL,
	"event_seq" bigint NOT NULL,
	"tx_hash" text NOT NULL,
	"root_after" text NOT NULL,
	CONSTRAINT "payroll_removed_leaves_payroll_id_beneficiary_pk" PRIMARY KEY("payroll_id","beneficiary")
);
--> statement-breakpoint
CREATE TABLE "payrolls" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_account" uuid,
	"owner_address" text NOT NULL,
	"address" text NOT NULL,
	"policy_id" text NOT NULL,
	"asset_name" text NOT NULL,
	"claim_after" bigint NOT NULL,
	"initial_root" text NOT NULL,
	"locked_value" jsonb NOT NULL,
	"label" text,
	"shard" integer,
	"status" text NOT NULL,
	"live_utxo" text,
	"current_root" text NOT NULL,
	CONSTRAINT "payrolls_status_check" CHECK ("payrolls"."status" IN ('open', 'emptied', 'reclaimed'))
);
--> statement-breakpoint
ALTER TABLE "payroll_events" ADD CONSTRAINT "payroll_events_payroll_id_payrolls_id_fk" FOREIGN KEY ("payroll_id") REFERENCES "public"."payrolls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_leaves" ADD CONSTRAINT "payroll_leaves_payroll_id_payrolls_id_fk" FOREIGN KEY ("payroll_id") REFERENCES "public"."payrolls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_leaves" ADD CONSTRAINT "payroll_leaves_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_removed_leaves" ADD CONSTRAINT "payroll_removed_leaves_event_seq_payroll_events_seq_fk" FOREIGN KEY ("event_seq") REFERENCES "public"."payroll_events"("seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_removed_leaves" ADD CONSTRAINT "payroll_removed_leaves_leaf_fk" FOREIGN KEY ("payroll_id","beneficiary") REFERENCES "public"."payroll_leaves"("payroll_id","beneficiary") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payrolls" ADD CONSTRAINT "payrolls_owner_account_accounts_id_fk" FOREIGN KEY ("owner_account") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_events_by_payroll" ON "payroll_events" USING btree ("payroll_id","seq");--> statement-breakpoint
CREATE INDEX "payroll_leaves_by_member" ON "payroll_leaves" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "payrolls_by_live_utxo" ON "payrolls" USING btree ("live_utxo");--> statement-breakpoint
-- Written by hand (Drizzle has no triggers): the payroll history is append-only.
CREATE FUNCTION "forbid_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;--> statement-breakpoint
CREATE TRIGGER "payroll_leaves_append_only" BEFORE UPDATE OR DELETE ON "payroll_leaves" FOR EACH ROW EXECUTE FUNCTION "forbid_change"();--> statement-breakpoint
CREATE TRIGGER "payroll_events_append_only" BEFORE UPDATE OR DELETE ON "payroll_events" FOR EACH ROW EXECUTE FUNCTION "forbid_change"();--> statement-breakpoint
CREATE TRIGGER "payroll_removed_leaves_append_only" BEFORE UPDATE OR DELETE ON "payroll_removed_leaves" FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
