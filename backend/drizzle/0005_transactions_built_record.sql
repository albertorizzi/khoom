ALTER TABLE "transactions" ADD COLUMN "built_record" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "required_signers" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "threshold" integer DEFAULT 1 NOT NULL;