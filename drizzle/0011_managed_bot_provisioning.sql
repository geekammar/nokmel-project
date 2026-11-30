CREATE TABLE "managed_bot_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"manager_bot_id" text NOT NULL,
	"suggested_username" text NOT NULL,
	"challenge_hash" text NOT NULL,
	"challenge_ciphertext" text,
	"telegram_user_id" text,
	"telegram_username" text,
	"child_bot_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"manager_start_update_id" text,
	"provisioned_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "managed_bot_attempts_purpose" CHECK ("managed_bot_attempts"."purpose" in ('storefront', 'merchant'))
);
--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD COLUMN "managed_provisioning_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD COLUMN "expected_telegram_user_id" text;--> statement-breakpoint
ALTER TABLE "notification_bot_attempts" ADD COLUMN "managed_provisioning_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_bot_attempts" ADD COLUMN "expected_telegram_user_id" text;--> statement-breakpoint
ALTER TABLE "managed_bot_attempts" ADD CONSTRAINT "managed_bot_attempts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_bot_attempts" ADD CONSTRAINT "managed_bot_attempts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "managed_bot_attempts_username_unique" ON "managed_bot_attempts" USING btree ("suggested_username");--> statement-breakpoint
CREATE UNIQUE INDEX "managed_bot_attempts_challenge_unique" ON "managed_bot_attempts" USING btree ("challenge_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "managed_bot_attempts_child_unique" ON "managed_bot_attempts" USING btree ("child_bot_id");--> statement-breakpoint
CREATE INDEX "managed_bot_attempts_store_purpose_idx" ON "managed_bot_attempts" USING btree ("store_id","purpose","created_at");--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD CONSTRAINT "channel_link_attempts_managed_provisioning_id_managed_bot_attempts_id_fk" FOREIGN KEY ("managed_provisioning_id") REFERENCES "public"."managed_bot_attempts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_bot_attempts" ADD CONSTRAINT "notification_bot_attempts_managed_provisioning_id_managed_bot_attempts_id_fk" FOREIGN KEY ("managed_provisioning_id") REFERENCES "public"."managed_bot_attempts"("id") ON DELETE no action ON UPDATE no action;