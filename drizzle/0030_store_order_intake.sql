ALTER TABLE "checkout_quotes" ADD COLUMN "order_intake_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "order_intake_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "order_intake_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD CONSTRAINT "checkout_quotes_order_intake_revision_nonnegative" CHECK ("checkout_quotes"."order_intake_revision" >= 0);--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_order_intake_revision_nonnegative" CHECK ("stores"."order_intake_revision" >= 0);