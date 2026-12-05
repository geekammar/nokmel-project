CREATE TYPE "public"."telegram_storefront_mode" AS ENUM('classic', 'smart');--> statement-breakpoint
ALTER TYPE "public"."channel_message_kind" ADD VALUE 'rich';--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "view_delivery_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_buyers" ADD COLUMN "provider_bot_id" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "classic_commands_ready" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD COLUMN "provider_bot_id" text;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD COLUMN "view_revision" integer;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "telegram_storefront_mode" "telegram_storefront_mode" DEFAULT 'classic' NOT NULL;--> statement-breakpoint
-- Keep existing buyer IDs and their commerce history with the recorded bot.
-- An unbound legacy connection cannot reliably identify its previous bot.
UPDATE "channel_buyers" AS buyer SET "provider_bot_id" = COALESCE(connection."provider_bot_id", '')
FROM "channel_connections" AS connection WHERE connection."id" = buyer."connection_id";--> statement-breakpoint
UPDATE "channel_updates" AS update_log SET "provider_bot_id" = COALESCE(connection."provider_bot_id", '')
FROM "channel_connections" AS connection WHERE connection."id" = update_log."connection_id";--> statement-breakpoint
ALTER TABLE "channel_buyers" ALTER COLUMN "provider_bot_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_updates" ALTER COLUMN "provider_bot_id" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_buyers_bot_user_unique" ON "channel_buyers" USING btree ("connection_id","provider_bot_id","provider_user_id");--> statement-breakpoint
DROP INDEX "channel_buyers_connection_provider_user_unique";--> statement-breakpoint
ALTER TABLE "channel_updates" DROP CONSTRAINT "channel_updates_connection_id_update_id_pk";--> statement-breakpoint
ALTER TABLE "channel_updates" ADD CONSTRAINT "channel_updates_connection_id_provider_bot_id_update_id_pk" PRIMARY KEY("connection_id","provider_bot_id","update_id");--> statement-breakpoint
DROP INDEX "channel_inquiries_source_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "channel_inquiries_buyer_source_unique" ON "channel_inquiries" USING btree ("buyer_id","source_update_id");
