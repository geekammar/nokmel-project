ALTER TYPE "public"."channel_view" ADD VALUE 'categories' BEFORE 'home';--> statement-breakpoint
ALTER TYPE "public"."channel_view" ADD VALUE 'languages' BEFORE 'home';--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "language_return_view" "channel_view";--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "storefront_order" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "category_layout" text DEFAULT 'grouped' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "telegram_default_zone_id" uuid;