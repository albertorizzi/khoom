ALTER TABLE "transaction_signatures" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_leaves" ADD COLUMN "payment_key" text;--> statement-breakpoint
CREATE INDEX "payroll_leaves_by_payment_key" ON "payroll_leaves" USING btree ("payment_key");