CREATE TYPE "public"."notification_attempt_outcome" AS ENUM('sent', 'retry', 'unknown', 'terminal');--> statement-breakpoint
CREATE TYPE "public"."notification_bot_attempt_state" AS ENUM('awaiting_telegram', 'candidate_recorded', 'confirmed', 'expired', 'ambiguous', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."notification_bot_status" AS ENUM('linking', 'active', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."notification_event_status" AS ENUM('pending', 'processing', 'sent', 'unknown', 'failed', 'superseded', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."notification_target_kind" AS ENUM('merchant');--> statement-breakpoint
CREATE TABLE "notification_bot_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL,
	"secret_hash" text NOT NULL,
	"secret_ciphertext" text,
	"state" "notification_bot_attempt_state" DEFAULT 'awaiting_telegram' NOT NULL,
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
	CONSTRAINT "notification_bot_attempts_bot_id_unique" UNIQUE("bot_id","id")
);
--> statement-breakpoint
CREATE TABLE "notification_bot_updates" (
	"bot_id" uuid NOT NULL,
	"update_id" bigint NOT NULL,
	"store_id" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_bot_updates_bot_id_update_id_pk" PRIMARY KEY("bot_id","update_id")
);
--> statement-breakpoint
CREATE TABLE "notification_bots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"provider" "channel_provider" DEFAULT 'telegram' NOT NULL,
	"status" "notification_bot_status" DEFAULT 'linking' NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"provider_bot_id" text,
	"bot_username" text,
	"bot_token_ciphertext" text NOT NULL,
	"webhook_secret_hash" text NOT NULL,
	"webhook_secret_ciphertext" text NOT NULL,
	"webhook_url" text NOT NULL,
	"linked_telegram_user_id" text,
	"linked_telegram_chat_id" text,
	"linked_telegram_username" text,
	"provider_verified_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"last_test_at" timestamp with time zone,
	"last_test_status" text,
	"last_test_error_code" text,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_bots_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "notification_bots_generation_positive" CHECK ("notification_bots"."generation" > 0)
);
--> statement-breakpoint
CREATE TABLE "notification_delivery_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"outcome" "notification_attempt_outcome" NOT NULL,
	"error_code" text,
	"provider_message_id" integer,
	"retry_after_at" timestamp with time zone,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notification_delivery_attempts_attempt_positive" CHECK ("notification_delivery_attempts"."attempt" > 0)
);
--> statement-breakpoint
CREATE TABLE "notification_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"event_version" integer DEFAULT 1 NOT NULL,
	"dedupe_key" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"target_generation" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "notification_event_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now(),
	"lease_until" timestamp with time zone,
	"lease_token" bigint DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"last_error_code" text,
	"last_attempt_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"terminal_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_events_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "notification_events_version_positive" CHECK ("notification_events"."event_version" > 0),
	CONSTRAINT "notification_events_attempts_nonnegative" CHECK ("notification_events"."attempts" >= 0),
	CONSTRAINT "notification_events_lease_token_nonnegative" CHECK ("notification_events"."lease_token" >= 0),
	CONSTRAINT "notification_events_target_generation_positive" CHECK ("notification_events"."target_generation" > 0)
);
--> statement-breakpoint
CREATE TABLE "notification_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" "notification_target_kind" NOT NULL,
	"provider" "channel_provider" DEFAULT 'telegram' NOT NULL,
	"bot_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_targets_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "notification_targets_generation_positive" CHECK ("notification_targets"."generation" > 0)
);
--> statement-breakpoint
CREATE TABLE "scheduler_leases" (
	"key" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"lease_until" timestamp with time zone NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"last_started_at" timestamp with time zone NOT NULL,
	"last_finished_at" timestamp with time zone,
	"last_result" jsonb,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "scheduler_leases_generation_nonnegative" CHECK ("scheduler_leases"."generation" >= 0)
);
--> statement-breakpoint
ALTER TABLE "notification_intents" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "notification_intents" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_intents" ADD COLUMN "lease_token" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_intents" ADD COLUMN "lease_owner" text;--> statement-breakpoint
ALTER TABLE "notification_intents" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_bot_attempts" ADD CONSTRAINT "notification_bot_attempts_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_bot_attempts" ADD CONSTRAINT "notification_bot_attempts_bot_store_fk" FOREIGN KEY ("bot_id","store_id") REFERENCES "public"."notification_bots"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_bot_updates" ADD CONSTRAINT "notification_bot_updates_bot_store_fk" FOREIGN KEY ("bot_id","store_id") REFERENCES "public"."notification_bots"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_bots" ADD CONSTRAINT "notification_bots_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_bots" ADD CONSTRAINT "notification_bots_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_event_store_fk" FOREIGN KEY ("event_id","store_id") REFERENCES "public"."notification_events"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_events" ADD CONSTRAINT "notification_events_target_store_fk" FOREIGN KEY ("target_id","store_id") REFERENCES "public"."notification_targets"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_targets" ADD CONSTRAINT "notification_targets_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_targets" ADD CONSTRAINT "notification_targets_bot_store_fk" FOREIGN KEY ("bot_id","store_id") REFERENCES "public"."notification_bots"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_bot_attempts_bot_secret_unique" ON "notification_bot_attempts" USING btree ("bot_id","secret_hash");--> statement-breakpoint
CREATE INDEX "notification_bot_attempts_bot_created_idx" ON "notification_bot_attempts" USING btree ("bot_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_bots_store_provider_unique" ON "notification_bots" USING btree ("store_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_bots_provider_bot_unique" ON "notification_bots" USING btree ("provider","provider_bot_id");--> statement-breakpoint
CREATE INDEX "notification_bots_store_created_idx" ON "notification_bots" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_delivery_attempts_event_idx" ON "notification_delivery_attempts" USING btree ("store_id","event_id","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_events_store_dedupe_unique" ON "notification_events" USING btree ("store_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "notification_events_dispatch_idx" ON "notification_events" USING btree ("status","next_attempt_at","created_at","id");--> statement-breakpoint
CREATE INDEX "notification_events_store_created_idx" ON "notification_events" USING btree ("store_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_targets_store_kind_unique" ON "notification_targets" USING btree ("store_id","kind");--> statement-breakpoint
CREATE INDEX "notification_targets_active_idx" ON "notification_targets" USING btree ("store_id","kind","active");--> statement-breakpoint
CREATE INDEX "notification_intents_dispatch_idx" ON "notification_intents" USING btree ("status","next_attempt_at","created_at","id");--> statement-breakpoint
ALTER TABLE "notification_intents" ADD CONSTRAINT "notification_intents_lease_token_nonnegative" CHECK ("notification_intents"."lease_token" >= 0);