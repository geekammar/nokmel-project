ALTER TABLE "checkout_quotes" ADD COLUMN "inventory_tracking" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "inventory_tracking" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "inventory_tracking_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "inventory_tracking_reviewed_at" timestamp with time zone;