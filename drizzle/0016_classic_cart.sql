ALTER TABLE "channel_buyer_sessions" ADD COLUMN "cart_page" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_cart_items" ADD COLUMN "added_unit_price_minor" integer;