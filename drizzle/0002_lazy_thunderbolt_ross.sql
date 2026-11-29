CREATE TYPE "public"."channel_connection_status" AS ENUM('linking', 'active', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."channel_input_state" AS ENUM('none', 'search', 'ask_seller');--> statement-breakpoint
CREATE TYPE "public"."channel_inquiry_status" AS ENUM('pending', 'sent', 'unknown', 'failed');--> statement-breakpoint
CREATE TYPE "public"."channel_link_state" AS ENUM('awaiting_telegram', 'candidate_recorded', 'confirmed', 'expired', 'ambiguous', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."channel_message_kind" AS ENUM('text', 'photo');--> statement-breakpoint
CREATE TYPE "public"."channel_provider" AS ENUM('telegram');--> statement-breakpoint
CREATE TYPE "public"."channel_update_kind" AS ENUM('link', 'browse');--> statement-breakpoint
CREATE TYPE "public"."channel_update_status" AS ENUM('delivering', 'processed', 'failed', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."channel_view" AS ENUM('home', 'results', 'product');--> statement-breakpoint
CREATE TABLE "channel_buyer_sessions" (
	"buyer_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"view" "channel_view" DEFAULT 'home' NOT NULL,
	"locale" "store_locale" DEFAULT 'ar' NOT NULL,
	"category_id" uuid,
	"search_query" text,
	"cursor_stack" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"product_id" uuid,
	"input_state" "channel_input_state" DEFAULT 'none' NOT NULL,
	"pending_product_id" uuid,
	"navigation_revision" integer DEFAULT 0 NOT NULL,
	"active_message_id" integer,
	"active_message_kind" "channel_message_kind",
	"prompt_message_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_buyer_sessions_revision_nonnegative" CHECK ("channel_buyer_sessions"."navigation_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "channel_buyers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_user_id" text NOT NULL,
	"username" text,
	"display_name" text,
	"locale" "store_locale" DEFAULT 'ar' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_buyers_store_id_unique" UNIQUE("store_id","id")
);
--> statement-breakpoint
CREATE TABLE "channel_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"provider" "channel_provider" DEFAULT 'telegram' NOT NULL,
	"status" "channel_connection_status" DEFAULT 'linking' NOT NULL,
	"provider_bot_id" text,
	"bot_username" text,
	"bot_token_ciphertext" text NOT NULL,
	"webhook_secret_hash" text NOT NULL,
	"webhook_secret_ciphertext" text NOT NULL,
	"webhook_url" text NOT NULL,
	"linked_by_user_id" uuid NOT NULL,
	"linked_telegram_user_id" text,
	"linked_telegram_chat_id" text,
	"linked_telegram_username" text,
	"provider_verified_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_connections_store_id_unique" UNIQUE("store_id","id")
);
--> statement-breakpoint
CREATE TABLE "channel_inquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"source_update_id" bigint NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"question" text NOT NULL,
	"buyer_username" text,
	"status" "channel_inquiry_status" DEFAULT 'pending' NOT NULL,
	"provider_message_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "channel_link_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"secret_hash" text NOT NULL,
	"secret_ciphertext" text,
	"state" "channel_link_state" DEFAULT 'awaiting_telegram' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"candidate_telegram_user_id" text,
	"candidate_chat_id" text,
	"candidate_username" text,
	"candidate_display_name" text,
	"candidate_recorded_at" timestamp with time zone,
	"confirmed_by_user_id" uuid,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_link_attempts_connection_id_unique" UNIQUE("connection_id","id")
);
--> statement-breakpoint
CREATE TABLE "channel_updates" (
	"connection_id" uuid NOT NULL,
	"update_id" bigint NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" "channel_update_kind" NOT NULL,
	"status" "channel_update_status" DEFAULT 'delivering' NOT NULL,
	"notice" text DEFAULT 'none' NOT NULL,
	"buyer_id" uuid,
	"telegram_chat_id" text NOT NULL,
	"callback_query_id" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"lease_until" timestamp with time zone,
	"last_error_code" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_updates_connection_id_update_id_pk" PRIMARY KEY("connection_id","update_id"),
	CONSTRAINT "channel_updates_attempts_positive" CHECK ("channel_updates"."attempts" >= 1)
);
--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD CONSTRAINT "channel_buyer_sessions_buyer_store_fk" FOREIGN KEY ("buyer_id","store_id") REFERENCES "public"."channel_buyers"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_buyers" ADD CONSTRAINT "channel_buyers_connection_store_fk" FOREIGN KEY ("connection_id","store_id") REFERENCES "public"."channel_connections"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD CONSTRAINT "channel_connections_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD CONSTRAINT "channel_connections_linked_by_user_id_users_id_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_inquiries" ADD CONSTRAINT "channel_inquiries_connection_store_fk" FOREIGN KEY ("connection_id","store_id") REFERENCES "public"."channel_connections"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_inquiries" ADD CONSTRAINT "channel_inquiries_buyer_store_fk" FOREIGN KEY ("buyer_id","store_id") REFERENCES "public"."channel_buyers"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD CONSTRAINT "channel_link_attempts_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD CONSTRAINT "channel_link_attempts_connection_store_fk" FOREIGN KEY ("connection_id","store_id") REFERENCES "public"."channel_connections"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD CONSTRAINT "channel_updates_connection_store_fk" FOREIGN KEY ("connection_id","store_id") REFERENCES "public"."channel_connections"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD CONSTRAINT "channel_updates_buyer_store_fk" FOREIGN KEY ("buyer_id","store_id") REFERENCES "public"."channel_buyers"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_buyers_connection_provider_user_unique" ON "channel_buyers" USING btree ("connection_id","provider_user_id");--> statement-breakpoint
CREATE INDEX "channel_buyers_connection_idx" ON "channel_buyers" USING btree ("connection_id","last_seen_at");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_connections_store_provider_unique" ON "channel_connections" USING btree ("store_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_connections_provider_bot_unique" ON "channel_connections" USING btree ("provider","provider_bot_id");--> statement-breakpoint
CREATE INDEX "channel_connections_store_idx" ON "channel_connections" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_inquiries_source_unique" ON "channel_inquiries" USING btree ("connection_id","source_update_id");--> statement-breakpoint
CREATE INDEX "channel_inquiries_connection_created_idx" ON "channel_inquiries" USING btree ("connection_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_link_attempts_connection_secret_unique" ON "channel_link_attempts" USING btree ("connection_id","secret_hash");--> statement-breakpoint
CREATE INDEX "channel_link_attempts_connection_created_idx" ON "channel_link_attempts" USING btree ("connection_id","created_at");--> statement-breakpoint
CREATE INDEX "channel_updates_connection_status_idx" ON "channel_updates" USING btree ("connection_id","status");