CREATE TYPE "public"."conversation_challenge_state" AS ENUM('awaiting_telegram', 'awaiting_confirmation', 'consumed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."conversation_context" AS ENUM('store', 'cart', 'product', 'order');--> statement-breakpoint
CREATE TYPE "public"."conversation_delivery_route" AS ENUM('notification_bot', 'store_bot', 'dashboard', 'buyer_store_bot');--> statement-breakpoint
CREATE TYPE "public"."conversation_delivery_status" AS ENUM('pending', 'claimed', 'sending', 'sent', 'failed', 'unknown', 'inbox_only');--> statement-breakpoint
CREATE TYPE "public"."conversation_recipient_route" AS ENUM('notification_bot', 'store_bot');--> statement-breakpoint
CREATE TYPE "public"."conversation_role" AS ENUM('buyer', 'merchant');--> statement-breakpoint
CREATE TYPE "public"."conversation_status" AS ENUM('waiting_for_merchant', 'waiting_for_buyer', 'closed');--> statement-breakpoint
CREATE TABLE "conversation_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"recipient_role" "conversation_role" NOT NULL,
	"route" "conversation_delivery_route" NOT NULL,
	"destination_key" text,
	"activation_stamp" text,
	"status" "conversation_delivery_status" NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"used_fallback" boolean DEFAULT false NOT NULL,
	"claim_token" uuid,
	"lease_until" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_deliveries_message_role_unique" UNIQUE("store_id","conversation_id","message_id","recipient_role"),
	CONSTRAINT "conversation_deliveries_fence_valid" CHECK (
    ("conversation_deliveries"."status" in ('claimed', 'sending')) = ("conversation_deliveries"."claim_token" is not null)
    and ("conversation_deliveries"."claim_token" is null) = ("conversation_deliveries"."lease_until" is null)
    and ("conversation_deliveries"."status" = 'sending') = ("conversation_deliveries"."started_at" is not null)
    and "conversation_deliveries"."attempts" between 0 and 8
  ),
	CONSTRAINT "conversation_deliveries_destination_valid" CHECK (
    ("conversation_deliveries"."destination_key" is null) = ("conversation_deliveries"."activation_stamp" is null)
    and (
      ("conversation_deliveries"."recipient_role" = 'merchant' and "conversation_deliveries"."route" in ('notification_bot', 'store_bot', 'dashboard')) or
      ("conversation_deliveries"."recipient_role" = 'buyer' and "conversation_deliveries"."route" = 'buyer_store_bot')
    )
    and ("conversation_deliveries"."status" not in ('pending', 'claimed', 'sending', 'sent') or "conversation_deliveries"."destination_key" is not null)
    and ("conversation_deliveries"."route" = 'dashboard') = ("conversation_deliveries"."status" = 'inbox_only')
  )
);
--> statement-breakpoint
CREATE TABLE "conversation_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"sender" "conversation_role" NOT NULL,
	"buyer_id" uuid,
	"merchant_user_id" uuid,
	"parent_message_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_messages_store_thread_id_unique" UNIQUE("store_id","conversation_id","id"),
	CONSTRAINT "conversation_messages_store_thread_seq_unique" UNIQUE("store_id","conversation_id","seq"),
	CONSTRAINT "conversation_messages_participant_valid" CHECK ((
    "conversation_messages"."sender" = 'buyer' and "conversation_messages"."buyer_id" is not null and "conversation_messages"."merchant_user_id" is null
  ) or (
    "conversation_messages"."sender" = 'merchant' and "conversation_messages"."merchant_user_id" is not null and "conversation_messages"."buyer_id" is null
  )),
	CONSTRAINT "conversation_messages_content_valid" CHECK ("conversation_messages"."seq" > 0 and
    char_length("conversation_messages"."body") between 1 and 1500 and "conversation_messages"."parent_message_id" is distinct from "conversation_messages"."id")
);
--> statement-breakpoint
CREATE TABLE "conversation_pairing_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"route" "conversation_recipient_route" NOT NULL,
	"notification_bot_id" uuid,
	"store_bot_connection_id" uuid,
	"provider_bot_id" text NOT NULL,
	"activation_stamp" text NOT NULL,
	"generation" integer,
	"preference_version" integer NOT NULL,
	"secret_hash" text NOT NULL,
	"state" "conversation_challenge_state" DEFAULT 'awaiting_telegram' NOT NULL,
	"expected_telegram_user_id" text,
	"candidate_telegram_user_id" text,
	"candidate_telegram_chat_id" text,
	"candidate_update_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_pairing_challenges_secret_hash_unique" UNIQUE("secret_hash"),
	CONSTRAINT "conversation_pairing_challenges_route_valid" CHECK (
    ("conversation_pairing_challenges"."route" = 'notification_bot' and "conversation_pairing_challenges"."notification_bot_id" is not null and "conversation_pairing_challenges"."store_bot_connection_id" is null
      and "conversation_pairing_challenges"."generation" is not null and "conversation_pairing_challenges"."generation" > 0)
    or ("conversation_pairing_challenges"."route" = 'store_bot' and "conversation_pairing_challenges"."notification_bot_id" is null and "conversation_pairing_challenges"."store_bot_connection_id" is not null
      and "conversation_pairing_challenges"."generation" is null)
  ),
	CONSTRAINT "conversation_pairing_challenges_lifecycle_valid" CHECK (
    "conversation_pairing_challenges"."version" > 0 and "conversation_pairing_challenges"."preference_version" > 0 and "conversation_pairing_challenges"."expires_at" > "conversation_pairing_challenges"."created_at"
    and ("conversation_pairing_challenges"."state" <> 'consumed' or ("conversation_pairing_challenges"."confirmed_at" is not null and "conversation_pairing_challenges"."consumed_at" is not null))
    and ("conversation_pairing_challenges"."state" not in ('awaiting_confirmation', 'consumed') or
      ("conversation_pairing_challenges"."candidate_telegram_user_id" is not null and "conversation_pairing_challenges"."candidate_telegram_chat_id" is not null))
  )
);
--> statement-breakpoint
CREATE TABLE "conversation_recipient_bindings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"route" "conversation_recipient_route" NOT NULL,
	"notification_bot_id" uuid,
	"store_bot_connection_id" uuid,
	"provider_bot_id" text NOT NULL,
	"activation_stamp" text NOT NULL,
	"generation" integer,
	"preference_version" integer NOT NULL,
	"telegram_user_id" text NOT NULL,
	"telegram_chat_id" text NOT NULL,
	"receive_opt_in" boolean DEFAULT false NOT NULL,
	"reply_opt_in" boolean DEFAULT false NOT NULL,
	"fallback_opt_in" boolean DEFAULT false NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"tested_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_recipient_bindings_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "conversation_recipient_bindings_route_unique" UNIQUE("store_id","route"),
	CONSTRAINT "conversation_recipient_bindings_route_valid" CHECK (
    ("conversation_recipient_bindings"."route" = 'notification_bot' and "conversation_recipient_bindings"."notification_bot_id" is not null and "conversation_recipient_bindings"."store_bot_connection_id" is null
      and "conversation_recipient_bindings"."generation" is not null and "conversation_recipient_bindings"."generation" > 0 and not "conversation_recipient_bindings"."fallback_opt_in")
    or ("conversation_recipient_bindings"."route" = 'store_bot' and "conversation_recipient_bindings"."notification_bot_id" is null and "conversation_recipient_bindings"."store_bot_connection_id" is not null
      and "conversation_recipient_bindings"."generation" is null)
  ),
	CONSTRAINT "conversation_recipient_bindings_version_valid" CHECK ("conversation_recipient_bindings"."version" > 0 and "conversation_recipient_bindings"."preference_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "conversation_recipient_preferences" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_recipient_preferences_version_valid" CHECK ("conversation_recipient_preferences"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "conversation_sources" (
	"store_id" uuid NOT NULL,
	"namespace" text NOT NULL,
	"key_kind" text NOT NULL,
	"key_hash" text NOT NULL,
	"fingerprint" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	CONSTRAINT "conversation_sources_store_id_namespace_key_kind_key_hash_pk" PRIMARY KEY("store_id","namespace","key_kind","key_hash"),
	CONSTRAINT "conversation_sources_key_kind_valid" CHECK ("conversation_sources"."key_kind" in ('operation', 'message'))
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"notification_bot_id" uuid,
	"store_bot_connection_id" uuid,
	"provider_bot_id" text NOT NULL,
	"activation_stamp" text NOT NULL,
	"telegram_chat_id" text NOT NULL,
	"telegram_message_id" text NOT NULL,
	"role" "conversation_role" NOT NULL,
	"direction" text NOT NULL,
	"binding_id" uuid,
	"binding_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_telegram_mappings_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "conversation_telegram_mappings_role_valid" CHECK (
    ("conversation_telegram_mappings"."notification_bot_id" is null) <> ("conversation_telegram_mappings"."store_bot_connection_id" is null)
    and ("conversation_telegram_mappings"."role" = 'merchant') = ("conversation_telegram_mappings"."binding_id" is not null)
    and ("conversation_telegram_mappings"."binding_id" is null) = ("conversation_telegram_mappings"."binding_version" is null)
    and ("conversation_telegram_mappings"."binding_version" is null or "conversation_telegram_mappings"."binding_version" > 0)
    and "conversation_telegram_mappings"."direction" in ('inbound', 'outbound')
  )
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"parent_mapping_id" uuid,
	"buyer_id" uuid,
	"context_type" "conversation_context",
	"context_ref" text,
	"notification_bot_id" uuid,
	"store_bot_connection_id" uuid,
	"activation_stamp" text NOT NULL,
	"provider_bot_id" text NOT NULL,
	"telegram_chat_id" text NOT NULL,
	"telegram_message_id" text NOT NULL,
	"telegram_user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_telegram_prompts_chat_message_unique" UNIQUE("store_id","provider_bot_id","telegram_chat_id","telegram_message_id"),
	CONSTRAINT "conversation_telegram_prompts_purpose_valid" CHECK (
    ("conversation_telegram_prompts"."notification_bot_id" is null) <> ("conversation_telegram_prompts"."store_bot_connection_id" is null)
    and (
      ("conversation_telegram_prompts"."purpose" = 'reply' and "conversation_telegram_prompts"."parent_mapping_id" is not null
        and "conversation_telegram_prompts"."buyer_id" is null and "conversation_telegram_prompts"."context_type" is null and "conversation_telegram_prompts"."context_ref" is null)
      or ("conversation_telegram_prompts"."purpose" = 'open' and "conversation_telegram_prompts"."parent_mapping_id" is null and "conversation_telegram_prompts"."buyer_id" is not null
        and "conversation_telegram_prompts"."notification_bot_id" is null and "conversation_telegram_prompts"."context_type" is not null and "conversation_telegram_prompts"."context_ref" is not null
        and (
          ("conversation_telegram_prompts"."context_type" in ('store', 'cart') and "conversation_telegram_prompts"."context_ref" = '') or
          ("conversation_telegram_prompts"."context_type" in ('order', 'product') and
            "conversation_telegram_prompts"."context_ref" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        ))
    )
  ),
	CONSTRAINT "conversation_telegram_prompts_valid" CHECK ("conversation_telegram_prompts"."expires_at" > "conversation_telegram_prompts"."created_at"
    and ("conversation_telegram_prompts"."consumed_at" is null or "conversation_telegram_prompts"."cancelled_at" is null))
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"buyer_display_name" text,
	"context_type" "conversation_context" NOT NULL,
	"context_ref" text DEFAULT '' NOT NULL,
	"context_snapshot" jsonb NOT NULL,
	"status" "conversation_status" DEFAULT 'waiting_for_merchant' NOT NULL,
	"inbox_priority" integer GENERATED ALWAYS AS (case when status = 'waiting_for_merchant' then 0 else 1 end) STORED,
	"version" integer DEFAULT 0 NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL,
	"last_sender" "conversation_role",
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "conversations_store_id_buyer_unique" UNIQUE("store_id","id","buyer_id"),
	CONSTRAINT "conversations_context_ref_valid" CHECK ((
    "conversations"."context_type" in ('store', 'cart') and "conversations"."context_ref" = ''
  ) or (
    "conversations"."context_type" in ('product', 'order') and
    "conversations"."context_ref" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )),
	CONSTRAINT "conversations_lifecycle_valid" CHECK (
    ("conversations"."status" = 'closed') = ("conversations"."closed_at" is not null)
    and "conversations"."version" >= "conversations"."last_seq" and "conversations"."last_seq" >= 0
    and ("conversations"."last_seq" = 0) = ("conversations"."last_sender" is null)
  )
);
--> statement-breakpoint
ALTER TABLE "conversation_deliveries" ADD CONSTRAINT "conversation_deliveries_message_fk" FOREIGN KEY ("store_id","conversation_id","message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_merchant_user_id_users_id_fk" FOREIGN KEY ("merchant_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_store_thread_fk" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversations"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_participant_fk" FOREIGN KEY ("store_id","conversation_id","buyer_id") REFERENCES "public"."conversations"("store_id","id","buyer_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_merchant_fk" FOREIGN KEY ("store_id","merchant_user_id") REFERENCES "public"."memberships"("store_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_parent_thread_fk" FOREIGN KEY ("store_id","conversation_id","parent_message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_pairing_challenges" ADD CONSTRAINT "conversation_pairing_challenges_store_id_conversation_recipient_preferences_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."conversation_recipient_preferences"("store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_pairing_challenges" ADD CONSTRAINT "conversation_pairing_challenges_owner_fk" FOREIGN KEY ("store_id","owner_user_id") REFERENCES "public"."memberships"("store_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_pairing_challenges" ADD CONSTRAINT "conversation_pairing_challenges_notification_fk" FOREIGN KEY ("store_id","notification_bot_id") REFERENCES "public"."notification_bots"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_pairing_challenges" ADD CONSTRAINT "conversation_pairing_challenges_connection_fk" FOREIGN KEY ("store_id","store_bot_connection_id") REFERENCES "public"."channel_connections"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_recipient_bindings" ADD CONSTRAINT "conversation_recipient_bindings_store_id_conversation_recipient_preferences_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."conversation_recipient_preferences"("store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_recipient_bindings" ADD CONSTRAINT "conversation_recipient_bindings_owner_fk" FOREIGN KEY ("store_id","owner_user_id") REFERENCES "public"."memberships"("store_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_recipient_bindings" ADD CONSTRAINT "conversation_recipient_bindings_notification_fk" FOREIGN KEY ("store_id","notification_bot_id") REFERENCES "public"."notification_bots"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_recipient_bindings" ADD CONSTRAINT "conversation_recipient_bindings_connection_fk" FOREIGN KEY ("store_id","store_bot_connection_id") REFERENCES "public"."channel_connections"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_recipient_preferences" ADD CONSTRAINT "conversation_recipient_preferences_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_recipient_preferences" ADD CONSTRAINT "conversation_recipient_preferences_owner_fk" FOREIGN KEY ("store_id","owner_user_id") REFERENCES "public"."memberships"("store_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_sources" ADD CONSTRAINT "conversation_sources_message_fk" FOREIGN KEY ("store_id","conversation_id","message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_mappings" ADD CONSTRAINT "conversation_telegram_mappings_message_fk" FOREIGN KEY ("store_id","conversation_id","message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_mappings" ADD CONSTRAINT "conversation_telegram_mappings_notification_fk" FOREIGN KEY ("store_id","notification_bot_id") REFERENCES "public"."notification_bots"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_mappings" ADD CONSTRAINT "conversation_telegram_mappings_connection_fk" FOREIGN KEY ("store_id","store_bot_connection_id") REFERENCES "public"."channel_connections"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_mappings" ADD CONSTRAINT "conversation_telegram_mappings_binding_fk" FOREIGN KEY ("store_id","binding_id") REFERENCES "public"."conversation_recipient_bindings"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_parent_fk" FOREIGN KEY ("store_id","parent_mapping_id") REFERENCES "public"."conversation_telegram_mappings"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_buyer_fk" FOREIGN KEY ("store_id","buyer_id") REFERENCES "public"."channel_buyers"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_notification_fk" FOREIGN KEY ("store_id","notification_bot_id") REFERENCES "public"."notification_bots"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_connection_fk" FOREIGN KEY ("store_id","store_bot_connection_id") REFERENCES "public"."channel_connections"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_buyer_store_fk" FOREIGN KEY ("store_id","buyer_id") REFERENCES "public"."channel_buyers"("store_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_deliveries_pending_idx" ON "conversation_deliveries" USING btree ("store_id","next_attempt_at","id") WHERE "conversation_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "conversation_deliveries_lease_idx" ON "conversation_deliveries" USING btree ("store_id","lease_until","id") WHERE "conversation_deliveries"."status" in ('claimed', 'sending');--> statement-breakpoint
CREATE INDEX "conversation_messages_inbox_rate_idx" ON "conversation_messages" USING btree ("store_id","created_at") WHERE "conversation_messages"."sender" = 'buyer';--> statement-breakpoint
CREATE INDEX "conversation_messages_buyer_rate_idx" ON "conversation_messages" USING btree ("store_id","buyer_id","created_at");--> statement-breakpoint
CREATE INDEX "conversation_messages_merchant_rate_idx" ON "conversation_messages" USING btree ("store_id","merchant_user_id","created_at");--> statement-breakpoint
CREATE INDEX "conversation_pairing_challenges_store_route_idx" ON "conversation_pairing_challenges" USING btree ("store_id","route","created_at");--> statement-breakpoint
CREATE INDEX "conversation_sources_thread_message_idx" ON "conversation_sources" USING btree ("store_id","conversation_id","message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_telegram_mappings_notification_unique" ON "conversation_telegram_mappings" USING btree ("store_id","notification_bot_id","provider_bot_id","telegram_chat_id","telegram_message_id") WHERE "conversation_telegram_mappings"."notification_bot_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_telegram_mappings_connection_unique" ON "conversation_telegram_mappings" USING btree ("store_id","store_bot_connection_id","provider_bot_id","telegram_chat_id","telegram_message_id") WHERE "conversation_telegram_mappings"."store_bot_connection_id" is not null;--> statement-breakpoint
CREATE INDEX "conversation_telegram_mappings_message_idx" ON "conversation_telegram_mappings" USING btree ("store_id","conversation_id","message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_open_context_unique" ON "conversations" USING btree ("store_id","buyer_id","context_type","context_ref") WHERE "conversations"."status" <> 'closed';--> statement-breakpoint
CREATE INDEX "conversations_inbox_idx" ON "conversations" USING btree ("store_id","inbox_priority","last_activity_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE FUNCTION "reject_conversation_message_update"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Canonical conversation messages are immutable' USING ERRCODE = '55000';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "conversation_messages_immutable"
BEFORE UPDATE ON "conversation_messages"
FOR EACH ROW EXECUTE FUNCTION "reject_conversation_message_update"();
