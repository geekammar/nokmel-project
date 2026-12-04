DROP INDEX "media_assets_product_unique";--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "product_photo_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "product_position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "media_assets_product_position_unique" ON "media_assets" USING btree ("product_id","product_position");