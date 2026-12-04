ALTER TABLE "channel_buyer_sessions" ADD COLUMN "checkout_zone_query" text;--> statement-breakpoint
ALTER TABLE "store_shipping_zones" ADD COLUMN "flat_rate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "store_shipping_zones" ADD COLUMN "destinations" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "store_shipping_zones_flat_rate_unique" ON "store_shipping_zones" USING btree ("store_id") WHERE "store_shipping_zones"."flat_rate";