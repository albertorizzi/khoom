CREATE TYPE "public"."invitation_status" AS ENUM('pending', 'accepted', 'declined', 'revoked');--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"chain" "chain" NOT NULL,
	"address" text NOT NULL,
	"match_key" text NOT NULL,
	"is_signer" boolean NOT NULL,
	"is_employee" boolean NOT NULL,
	"display_name" text NOT NULL,
	"twitter" text,
	"discord" text,
	"salary_unit" text,
	"salary_quantity" numeric,
	"status" "invitation_status" DEFAULT 'pending' NOT NULL,
	"invited_by" uuid,
	"decided_by" uuid,
	"acceptance_signature" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "signer_type" "chain";--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "signer_key" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "payout_address" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "salary_unit" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "salary_quantity" numeric;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_pending_wallet" ON "invitations" USING btree ("organization_id","chain","match_key") WHERE "invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "invitations_wallet_idx" ON "invitations" USING btree ("chain","match_key");--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_org_signer" UNIQUE("organization_id","signer_type","signer_key");