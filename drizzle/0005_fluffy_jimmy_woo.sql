CREATE TYPE "public"."manual_payment_attempt_state" AS ENUM('sender_phone', 'proof', 'submitted');--> statement-breakpoint
CREATE TYPE "public"."manual_payment_event_action" AS ENUM('submitted', 'verified', 'rejected', 'expired', 'late_submitted', 'late_verified', 'late_rejected');--> statement-breakpoint
CREATE TYPE "public"."manual_payment_event_source" AS ENUM('buyer', 'merchant_dashboard', 'merchant_tool', 'system');--> statement-breakpoint
CREATE TYPE "public"."manual_payment_evidence_kind" AS ENUM('reference', 'screenshot');--> statement-breakpoint
CREATE TYPE "public"."manual_payment_review_decision" AS ENUM('verified', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_method" ADD VALUE 'manual_wallet';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_awaiting_proof';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_under_review';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_verified';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_rejected';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_expired';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_cancelled';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'wallet_refund_due';--> statement-breakpoint
ALTER TYPE "public"."checkout_step" ADD VALUE 'payment' BEFORE 'review';--> statement-breakpoint
ALTER TYPE "public"."notification_intent_kind" ADD VALUE 'wallet_instructions';--> statement-breakpoint
CREATE TABLE "manual_payment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"state" "manual_payment_attempt_state" DEFAULT 'sender_phone' NOT NULL,
	"sender_phone" text,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_payment_attempts_store_id_unique" UNIQUE("store_id","id")
);
--> statement-breakpoint
CREATE TABLE "manual_payment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"evidence_id" uuid,
	"actor_user_id" uuid,
	"source" "manual_payment_event_source" NOT NULL,
	"action" "manual_payment_event_action" NOT NULL,
	"from_payment_status" "checkout_payment_status" NOT NULL,
	"to_payment_status" "checkout_payment_status" NOT NULL,
	"order_revision" integer NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "manual_payment_events_revision_nonnegative" CHECK ("manual_payment_events"."order_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "manual_payment_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"attempt_id" uuid,
	"kind" "manual_payment_evidence_kind" NOT NULL,
	"sender_phone" text NOT NULL,
	"reference_text" text,
	"content_type" text,
	"byte_size" integer,
	"late" boolean DEFAULT false NOT NULL,
	"submission_key" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_payment_evidence_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "manual_payment_evidence_shape" CHECK (("manual_payment_evidence"."kind" = 'reference' and "manual_payment_evidence"."reference_text" is not null and "manual_payment_evidence"."content_type" is null and "manual_payment_evidence"."byte_size" is null)
        or ("manual_payment_evidence"."kind" = 'screenshot' and "manual_payment_evidence"."reference_text" is null and "manual_payment_evidence"."content_type" is not null and "manual_payment_evidence"."byte_size" > 0))
);
--> statement-breakpoint
CREATE TABLE "manual_payment_evidence_blobs" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"bytes" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manual_payment_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"evidence_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"source" "manual_payment_event_source" NOT NULL,
	"decision" "manual_payment_review_decision" NOT NULL,
	"reason" text NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "manual_payment_reviews_store_id_unique" UNIQUE("store_id","id")
);
--> statement-breakpoint
CREATE TABLE "manual_wallet_settings" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"recipient_name" text DEFAULT '' NOT NULL,
	"recipient_phone" text DEFAULT '' NOT NULL,
	"instructions_ar" text DEFAULT '' NOT NULL,
	"instructions_en" text DEFAULT '' NOT NULL,
	"expiry_hours" integer DEFAULT 24 NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_wallet_settings_expiry_range" CHECK ("manual_wallet_settings"."expiry_hours" between 1 and 168),
	CONSTRAINT "manual_wallet_settings_revision_nonnegative" CHECK ("manual_wallet_settings"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "payment_order_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "payment_step" "manual_payment_attempt_state";--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "payment_input_update_id" bigint;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD COLUMN "payment_order_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD COLUMN "payment_evidence_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD COLUMN "payment_proof_file_id" text;--> statement-breakpoint
ALTER TABLE "checkout_carts" ADD COLUMN "payment_method" "checkout_payment_method";--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "payment_method" "checkout_payment_method" DEFAULT 'cod' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "payment_recipient_name" text;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "payment_recipient_phone" text;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "payment_instructions_ar" text;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "payment_instructions_en" text;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "payment_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_recipient_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_recipient_phone" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_instructions_ar" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_instructions_en" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "manual_payment_attempts" ADD CONSTRAINT "manual_payment_attempts_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_events" ADD CONSTRAINT "manual_payment_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_events" ADD CONSTRAINT "manual_payment_events_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_events" ADD CONSTRAINT "manual_payment_events_evidence_store_fk" FOREIGN KEY ("evidence_id","store_id") REFERENCES "public"."manual_payment_evidence"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_evidence" ADD CONSTRAINT "manual_payment_evidence_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_evidence" ADD CONSTRAINT "manual_payment_evidence_attempt_store_fk" FOREIGN KEY ("attempt_id","store_id") REFERENCES "public"."manual_payment_attempts"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_evidence_blobs" ADD CONSTRAINT "manual_payment_evidence_blobs_evidence_id_manual_payment_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."manual_payment_evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_evidence_blobs" ADD CONSTRAINT "manual_payment_evidence_blobs_evidence_store_fk" FOREIGN KEY ("evidence_id","store_id") REFERENCES "public"."manual_payment_evidence"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_reviews" ADD CONSTRAINT "manual_payment_reviews_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_reviews" ADD CONSTRAINT "manual_payment_reviews_evidence_store_fk" FOREIGN KEY ("evidence_id","store_id") REFERENCES "public"."manual_payment_evidence"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment_reviews" ADD CONSTRAINT "manual_payment_reviews_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_wallet_settings" ADD CONSTRAINT "manual_wallet_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "manual_payment_attempts_open_order_unique" ON "manual_payment_attempts" USING btree ("store_id","order_id") WHERE "manual_payment_attempts"."submitted_at" is null;--> statement-breakpoint
CREATE INDEX "manual_payment_attempts_order_created_idx" ON "manual_payment_attempts" USING btree ("store_id","order_id","created_at","id");--> statement-breakpoint
CREATE INDEX "manual_payment_events_order_created_idx" ON "manual_payment_events" USING btree ("store_id","order_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "manual_payment_evidence_submission_unique" ON "manual_payment_evidence" USING btree ("store_id","submission_key");--> statement-breakpoint
CREATE UNIQUE INDEX "manual_payment_evidence_order_late_unique" ON "manual_payment_evidence" USING btree ("store_id","order_id","late");--> statement-breakpoint
CREATE INDEX "manual_payment_evidence_order_created_idx" ON "manual_payment_evidence" USING btree ("store_id","order_id","submitted_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "manual_payment_reviews_evidence_unique" ON "manual_payment_reviews" USING btree ("evidence_id");--> statement-breakpoint
CREATE INDEX "manual_payment_reviews_order_created_idx" ON "manual_payment_reviews" USING btree ("store_id","order_id","reviewed_at","id");