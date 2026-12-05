CREATE TABLE "conversation_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"recipient_role" text NOT NULL,
	"destination" text,
	"route_stamp" text,
	"status" text NOT NULL,
	"failure" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"fallback_used" boolean DEFAULT false NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claim_token" uuid,
	"lease_until" timestamp with time zone,
	"started_at" timestamp with time zone,
	"external_message_id" text,
	CONSTRAINT "conversation_deliveries_message_unique" UNIQUE("store_id","conversation_id","message_id"),
	CONSTRAINT "conversation_deliveries_state_valid" CHECK (
    "conversation_deliveries"."status" in ('pending', 'claimed', 'sent', 'failed', 'unknown')
    and "conversation_deliveries"."recipient_role" in ('buyer', 'merchant') and "conversation_deliveries"."attempts" >= 0
    and ("conversation_deliveries"."status" = 'claimed') = ("conversation_deliveries"."claim_token" is not null)
    and ("conversation_deliveries"."status" = 'claimed') = ("conversation_deliveries"."lease_until" is not null)
    and ("conversation_deliveries"."started_at" is null or "conversation_deliveries"."status" = 'claimed')
    and ("conversation_deliveries"."status" = 'sent') = ("conversation_deliveries"."external_message_id" is not null)
    and ("conversation_deliveries"."status" in ('failed', 'unknown')) = ("conversation_deliveries"."failure" is not null)
    and ("conversation_deliveries"."destination" is null) = ("conversation_deliveries"."route_stamp" is null)
    and ("conversation_deliveries"."status" = 'failed' or "conversation_deliveries"."destination" is not null)
  )
);
--> statement-breakpoint
CREATE TABLE "conversation_message_sources" (
	"store_id" uuid NOT NULL,
	"key" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	CONSTRAINT "conversation_message_sources_store_id_key_pk" PRIMARY KEY("store_id","key"),
	CONSTRAINT "conversation_message_sources_key_valid" CHECK (char_length("conversation_message_sources"."key") = 64)
);
--> statement-breakpoint
CREATE TABLE "conversation_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"sender_role" text NOT NULL,
	"sender_buyer_id" uuid,
	"sender_user_id" uuid,
	"text" text NOT NULL,
	"parent_id" uuid,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "conversation_messages_thread_id_unique" UNIQUE("store_id","conversation_id","id"),
	CONSTRAINT "conversation_messages_thread_seq_unique" UNIQUE("store_id","conversation_id","seq"),
	CONSTRAINT "conversation_messages_sender_valid" CHECK (
    ("conversation_messages"."sender_role" = 'buyer' and "conversation_messages"."sender_buyer_id" is not null and "conversation_messages"."sender_user_id" is null) or
    ("conversation_messages"."sender_role" = 'merchant' and "conversation_messages"."sender_user_id" is not null and "conversation_messages"."sender_buyer_id" is null)
  ),
	CONSTRAINT "conversation_messages_content_valid" CHECK ("conversation_messages"."seq" > 0 and char_length("conversation_messages"."text") between 1 and 1500
    and "conversation_messages"."parent_id" is distinct from "conversation_messages"."id" and char_length("conversation_messages"."fingerprint") = 64)
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_bindings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"store_bot_id" uuid,
	"notification_bot_id" uuid,
	"provider_bot_id" text NOT NULL,
	"activation_stamp" text NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" text NOT NULL,
	"telegram_user_id" text NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"tested_at" timestamp with time zone,
	"consented_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "conversation_telegram_bindings_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "conversation_telegram_bindings_one_bot" CHECK (num_nonnulls("conversation_telegram_bindings"."store_bot_id", "conversation_telegram_bindings"."notification_bot_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"store_bot_id" uuid,
	"notification_bot_id" uuid,
	"provider_bot_id" text NOT NULL,
	"activation_stamp" text NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expected_telegram_user_id" text,
	"confirmation_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"observed_chat_id" text,
	"observed_telegram_user_id" text,
	"observed_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"tested_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "conversation_telegram_challenges_one_bot" CHECK (num_nonnulls("conversation_telegram_challenges"."store_bot_id", "conversation_telegram_challenges"."notification_bot_id") = 1),
	CONSTRAINT "conversation_telegram_challenges_state_valid" CHECK (
    "conversation_telegram_challenges"."expires_at" > "conversation_telegram_challenges"."created_at"
    and num_nonnulls("conversation_telegram_challenges"."observed_chat_id", "conversation_telegram_challenges"."observed_telegram_user_id", "conversation_telegram_challenges"."observed_at", "conversation_telegram_challenges"."confirmation_hash") in (0, 4)
    and ("conversation_telegram_challenges"."confirmed_at" is null or "conversation_telegram_challenges"."observed_at" is not null)
    and ("conversation_telegram_challenges"."tested_at" is null) = ("conversation_telegram_challenges"."confirmed_at" is null)
  )
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_messages" (
	"store_id" uuid NOT NULL,
	"endpoint_key" text NOT NULL,
	"chat_id" text NOT NULL,
	"telegram_message_id" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"recipient_binding_id" uuid,
	"viewer_role" text NOT NULL,
	"direction" text NOT NULL,
	CONSTRAINT "conversation_telegram_messages_store_id_endpoint_key_chat_id_telegram_message_id_pk" PRIMARY KEY("store_id","endpoint_key","chat_id","telegram_message_id"),
	CONSTRAINT "conversation_telegram_messages_role_valid" CHECK ("conversation_telegram_messages"."viewer_role" in ('buyer', 'merchant')
    and "conversation_telegram_messages"."direction" in ('inbound', 'delivered')
    and ("conversation_telegram_messages"."recipient_binding_id" is null or "conversation_telegram_messages"."viewer_role" = 'merchant'))
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_policies" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"store_bot_fallback_enabled" boolean DEFAULT false NOT NULL,
	"merchant_relay_disabled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "conversation_telegram_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"endpoint_key" text NOT NULL,
	"chat_id" text NOT NULL,
	"telegram_message_id" text NOT NULL,
	"telegram_user_id" text NOT NULL,
	"actor_role" text NOT NULL,
	"recipient_binding_id" uuid,
	"conversation_id" uuid,
	"parent_id" uuid,
	"context" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "conversation_telegram_prompts_locator_unique" UNIQUE("store_id","endpoint_key","chat_id","telegram_message_id"),
	CONSTRAINT "conversation_telegram_prompts_target_valid" CHECK (
    (("conversation_telegram_prompts"."actor_role" = 'buyer' and "conversation_telegram_prompts"."context" is not null and "conversation_telegram_prompts"."conversation_id" is null and "conversation_telegram_prompts"."parent_id" is null)
      or ("conversation_telegram_prompts"."actor_role" in ('buyer', 'merchant') and "conversation_telegram_prompts"."context" is null and "conversation_telegram_prompts"."conversation_id" is not null
        and "conversation_telegram_prompts"."parent_id" is not null))
    and num_nonnulls("conversation_telegram_prompts"."consumed_at", "conversation_telegram_prompts"."cancelled_at") <= 1
    and ("conversation_telegram_prompts"."recipient_binding_id" is null or "conversation_telegram_prompts"."actor_role" = 'merchant')
  )
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"context_kind" text NOT NULL,
	"context_id" uuid,
	"context" jsonb NOT NULL,
	"status" text NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL,
	"last_activity_at" timestamp (3) with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "conversations_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "conversations_store_thread_buyer_unique" UNIQUE("store_id","id","buyer_id"),
	CONSTRAINT "conversations_context_valid" CHECK (
    (("conversations"."context_kind" in ('store', 'cart') and "conversations"."context_id" is null) or
      ("conversations"."context_kind" in ('product', 'order') and "conversations"."context_id" is not null))
    and ("conversations"."context"->>'kind' = "conversations"."context_kind") is true
  ),
	CONSTRAINT "conversations_status_valid" CHECK ("conversations"."status" in ('waiting_for_merchant', 'waiting_for_buyer', 'closed')
    and ("conversations"."status" = 'closed') = ("conversations"."closed_at" is not null)),
	CONSTRAINT "conversations_version_valid" CHECK ("conversations"."version" >= "conversations"."last_seq" and "conversations"."last_seq" >= 0)
);
--> statement-breakpoint
ALTER TABLE "conversation_deliveries" ADD CONSTRAINT "conversation_deliveries_message_fk" FOREIGN KEY ("store_id","conversation_id","message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_message_sources" ADD CONSTRAINT "conversation_message_sources_message_fk" FOREIGN KEY ("store_id","conversation_id","message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_sender_user_id_users_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_thread_fk" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversations"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_thread_buyer_fk" FOREIGN KEY ("store_id","conversation_id","sender_buyer_id") REFERENCES "public"."conversations"("store_id","id","buyer_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_parent_fk" FOREIGN KEY ("store_id","conversation_id","parent_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_bindings" ADD CONSTRAINT "conversation_telegram_bindings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_bindings" ADD CONSTRAINT "conversation_telegram_bindings_store_bot_fk" FOREIGN KEY ("store_id","store_bot_id") REFERENCES "public"."channel_connections"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_bindings" ADD CONSTRAINT "conversation_telegram_bindings_notification_bot_fk" FOREIGN KEY ("store_id","notification_bot_id") REFERENCES "public"."notification_bots"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_challenges" ADD CONSTRAINT "conversation_telegram_challenges_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_challenges" ADD CONSTRAINT "conversation_telegram_challenges_store_bot_fk" FOREIGN KEY ("store_id","store_bot_id") REFERENCES "public"."channel_connections"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_challenges" ADD CONSTRAINT "conversation_telegram_challenges_notification_bot_fk" FOREIGN KEY ("store_id","notification_bot_id") REFERENCES "public"."notification_bots"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_messages" ADD CONSTRAINT "conversation_telegram_messages_canonical_fk" FOREIGN KEY ("store_id","conversation_id","message_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_messages" ADD CONSTRAINT "conversation_telegram_messages_binding_fk" FOREIGN KEY ("store_id","recipient_binding_id") REFERENCES "public"."conversation_telegram_bindings"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_policies" ADD CONSTRAINT "conversation_telegram_policies_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_parent_fk" FOREIGN KEY ("store_id","conversation_id","parent_id") REFERENCES "public"."conversation_messages"("store_id","conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_telegram_prompts" ADD CONSTRAINT "conversation_telegram_prompts_binding_fk" FOREIGN KEY ("store_id","recipient_binding_id") REFERENCES "public"."conversation_telegram_bindings"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_store_buyer_fk" FOREIGN KEY ("store_id","buyer_id") REFERENCES "public"."channel_buyers"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_deliveries_ready_idx" ON "conversation_deliveries" USING btree ("store_id","next_attempt_at","id") WHERE "conversation_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "conversation_deliveries_leases_idx" ON "conversation_deliveries" USING btree ("store_id","lease_until","id") WHERE "conversation_deliveries"."status" = 'claimed';--> statement-breakpoint
CREATE INDEX "conversation_deliveries_expiry_idx" ON "conversation_deliveries" USING btree ("store_id","expires_at","id") WHERE "conversation_deliveries"."status" in ('pending', 'claimed');--> statement-breakpoint
CREATE INDEX "conversation_message_sources_message_idx" ON "conversation_message_sources" USING btree ("store_id","conversation_id","message_id");--> statement-breakpoint
CREATE INDEX "conversation_messages_actor_rate_idx" ON "conversation_messages" USING btree ("store_id","sender_role",coalesce("sender_buyer_id", "sender_user_id"),"created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_telegram_bindings_store_bot_unique" ON "conversation_telegram_bindings" USING btree ("store_id","store_bot_id") WHERE "conversation_telegram_bindings"."revoked_at" is null and "conversation_telegram_bindings"."store_bot_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_telegram_bindings_notification_unique" ON "conversation_telegram_bindings" USING btree ("store_id","notification_bot_id") WHERE "conversation_telegram_bindings"."revoked_at" is null and "conversation_telegram_bindings"."notification_bot_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_telegram_challenges_token_unique" ON "conversation_telegram_challenges" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "conversation_telegram_challenges_bot_idx" ON "conversation_telegram_challenges" USING btree ("store_id","store_bot_id","created_at");--> statement-breakpoint
CREATE INDEX "conversation_telegram_challenges_notification_idx" ON "conversation_telegram_challenges" USING btree ("store_id","notification_bot_id","created_at");--> statement-breakpoint
CREATE INDEX "conversation_telegram_messages_parent_idx" ON "conversation_telegram_messages" USING btree ("store_id","conversation_id","message_id","endpoint_key","chat_id");--> statement-breakpoint
CREATE INDEX "conversation_telegram_messages_binding_idx" ON "conversation_telegram_messages" USING btree ("store_id","recipient_binding_id");--> statement-breakpoint
CREATE INDEX "conversation_telegram_prompts_expiry_idx" ON "conversation_telegram_prompts" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "conversation_telegram_prompts_binding_idx" ON "conversation_telegram_prompts" USING btree ("store_id","recipient_binding_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_open_context_unique" ON "conversations" USING btree ("store_id","buyer_id","context_kind",coalesce("context_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "conversations"."status" <> 'closed';--> statement-breakpoint
CREATE INDEX "conversations_inbox_idx" ON "conversations" USING btree ("store_id",(case when "status" = 'waiting_for_merchant' then 0 else 1 end),"last_activity_at" DESC NULLS LAST,"id" DESC NULLS LAST);