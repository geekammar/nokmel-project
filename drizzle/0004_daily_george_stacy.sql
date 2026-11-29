CREATE TYPE "public"."order_command" AS ENUM('accept', 'prepare', 'ship', 'deliver', 'collect', 'cancel', 'correct_address', 'fail_delivery', 'cod_follow_up', 'return_stock');--> statement-breakpoint
CREATE TYPE "public"."order_operation_source" AS ENUM('merchant_dashboard', 'merchant_tool');--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'accepted';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'preparing';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'shipped';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'delivered';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'collected';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'delivery_failed';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'cancelled';--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'returned';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'cod_collected';--> statement-breakpoint
ALTER TYPE "public"."checkout_payment_status" ADD VALUE 'cod_cancelled';--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"source" "order_operation_source" NOT NULL,
	"command" "order_command" NOT NULL,
	"from_fulfillment_status" "checkout_fulfillment_status" NOT NULL,
	"to_fulfillment_status" "checkout_fulfillment_status" NOT NULL,
	"from_payment_status" "checkout_payment_status" NOT NULL,
	"to_payment_status" "checkout_payment_status" NOT NULL,
	"order_revision" integer NOT NULL,
	"note" text,
	"address_before" text,
	"address_after" text,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_order_revision_unique" UNIQUE("order_id","order_revision"),
	CONSTRAINT "order_events_revision_positive" CHECK ("order_events"."order_revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "carrier" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tracking_number" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "collected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_failure_reason" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cod_follow_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cod_follow_up_note" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stock_returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_events_store_order_created_idx" ON "order_events" USING btree ("store_id","order_id","created_at","id");--> statement-breakpoint
CREATE INDEX "orders_store_created_idx" ON "orders" USING btree ("store_id","created_at","id");--> statement-breakpoint
CREATE INDEX "orders_store_fulfillment_created_idx" ON "orders" USING btree ("store_id","fulfillment_status","created_at","id");