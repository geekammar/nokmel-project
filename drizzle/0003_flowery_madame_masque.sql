CREATE TYPE "public"."checkout_cart_status" AS ENUM('open', 'converted');--> statement-breakpoint
CREATE TYPE "public"."checkout_fulfillment_status" AS ENUM('pending');--> statement-breakpoint
CREATE TYPE "public"."checkout_payment_method" AS ENUM('cod');--> statement-breakpoint
CREATE TYPE "public"."checkout_payment_status" AS ENUM('cod_pending');--> statement-breakpoint
CREATE TYPE "public"."checkout_quote_status" AS ENUM('pending', 'confirmed', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."checkout_step" AS ENUM('name', 'phone', 'address', 'zone', 'review');--> statement-breakpoint
CREATE TYPE "public"."inventory_reservation_status" AS ENUM('active', 'consumed', 'released');--> statement-breakpoint
CREATE TYPE "public"."notification_intent_kind" AS ENUM('order_receipt');--> statement-breakpoint
CREATE TYPE "public"."notification_intent_status" AS ENUM('pending', 'sent', 'unknown', 'failed');--> statement-breakpoint
ALTER TYPE "public"."channel_input_state" ADD VALUE 'checkout';--> statement-breakpoint
ALTER TYPE "public"."channel_view" ADD VALUE 'cart';--> statement-breakpoint
ALTER TYPE "public"."channel_view" ADD VALUE 'checkout';--> statement-breakpoint
ALTER TYPE "public"."channel_view" ADD VALUE 'orders';--> statement-breakpoint
CREATE TABLE "checkout_cart_items" (
	"cart_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkout_cart_items_cart_id_sku_id_pk" PRIMARY KEY("cart_id","sku_id"),
	CONSTRAINT "checkout_cart_items_quantity_range" CHECK ("checkout_cart_items"."quantity" > 0 and "checkout_cart_items"."quantity" <= 99)
);
--> statement-breakpoint
CREATE TABLE "checkout_carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"status" "checkout_cart_status" DEFAULT 'open' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"customer_name" text,
	"customer_phone" text,
	"address_text" text,
	"zone_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"converted_at" timestamp with time zone,
	CONSTRAINT "checkout_carts_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "checkout_carts_revision_nonnegative" CHECK ("checkout_carts"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "checkout_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"cart_id" uuid NOT NULL,
	"cart_revision" integer NOT NULL,
	"version" integer NOT NULL,
	"status" "checkout_quote_status" DEFAULT 'pending' NOT NULL,
	"checkout_key" text NOT NULL,
	"customer_name" text NOT NULL,
	"customer_phone" text NOT NULL,
	"address_text" text NOT NULL,
	"zone_id" uuid NOT NULL,
	"zone_name_ar" text NOT NULL,
	"zone_name_en" text NOT NULL,
	"shipping_fee_minor" integer NOT NULL,
	"subtotal_minor" integer NOT NULL,
	"total_minor" integer NOT NULL,
	"currency" "store_currency" DEFAULT 'EGP' NOT NULL,
	"lines" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"order_id" uuid,
	CONSTRAINT "checkout_quotes_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "checkout_quotes_cart_version_unique" UNIQUE("cart_id","version"),
	CONSTRAINT "checkout_quotes_version_positive" CHECK ("checkout_quotes"."version" > 0),
	CONSTRAINT "checkout_quotes_cart_revision_nonnegative" CHECK ("checkout_quotes"."cart_revision" >= 0),
	CONSTRAINT "checkout_quotes_shipping_nonnegative" CHECK ("checkout_quotes"."shipping_fee_minor" >= 0),
	CONSTRAINT "checkout_quotes_subtotal_nonnegative" CHECK ("checkout_quotes"."subtotal_minor" >= 0),
	CONSTRAINT "checkout_quotes_total_nonnegative" CHECK ("checkout_quotes"."total_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"status" "inventory_reservation_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"terminal_at" timestamp with time zone,
	CONSTRAINT "inventory_reservations_order_sku_unique" UNIQUE("order_id","sku_id"),
	CONSTRAINT "inventory_reservations_quantity_positive" CHECK ("inventory_reservations"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "notification_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" "notification_intent_kind" DEFAULT 'order_receipt' NOT NULL,
	"status" "notification_intent_status" DEFAULT 'pending' NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"delivery_message_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "notification_intents_order_kind_unique" UNIQUE("order_id","kind"),
	CONSTRAINT "notification_intents_attempts_nonnegative" CHECK ("notification_intents"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku_code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"unit_price_minor" integer NOT NULL,
	"quantity" integer NOT NULL,
	"line_total_minor" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_lines_order_sku_unique" UNIQUE("order_id","sku_id"),
	CONSTRAINT "order_lines_unit_price_nonnegative" CHECK ("order_lines"."unit_price_minor" >= 0),
	CONSTRAINT "order_lines_quantity_positive" CHECK ("order_lines"."quantity" > 0),
	CONSTRAINT "order_lines_total_nonnegative" CHECK ("order_lines"."line_total_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_number_counters" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"last_number" integer DEFAULT 1000 NOT NULL,
	CONSTRAINT "order_number_counters_positive" CHECK ("order_number_counters"."last_number" >= 1000)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"order_number" text NOT NULL,
	"payment_method" "checkout_payment_method" DEFAULT 'cod' NOT NULL,
	"payment_status" "checkout_payment_status" DEFAULT 'cod_pending' NOT NULL,
	"fulfillment_status" "checkout_fulfillment_status" DEFAULT 'pending' NOT NULL,
	"customer_name" text NOT NULL,
	"customer_phone" text NOT NULL,
	"address_text" text NOT NULL,
	"zone_id" uuid NOT NULL,
	"zone_name_ar" text NOT NULL,
	"zone_name_en" text NOT NULL,
	"shipping_fee_minor" integer NOT NULL,
	"subtotal_minor" integer NOT NULL,
	"total_minor" integer NOT NULL,
	"currency" "store_currency" DEFAULT 'EGP' NOT NULL,
	"quote_id" uuid NOT NULL,
	"quote_version" integer NOT NULL,
	"checkout_key" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_store_id_unique" UNIQUE("store_id","id"),
	CONSTRAINT "orders_shipping_nonnegative" CHECK ("orders"."shipping_fee_minor" >= 0),
	CONSTRAINT "orders_subtotal_nonnegative" CHECK ("orders"."subtotal_minor" >= 0),
	CONSTRAINT "orders_total_nonnegative" CHECK ("orders"."total_minor" >= 0),
	CONSTRAINT "orders_quote_version_positive" CHECK ("orders"."quote_version" > 0),
	CONSTRAINT "orders_revision_nonnegative" CHECK ("orders"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "checkout_step" "checkout_step";--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "checkout_quote_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "checkout_input_update_id" bigint;--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "last_order_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_buyer_sessions" ADD COLUMN "orders_cursor_stack" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_cart_items" ADD CONSTRAINT "checkout_cart_items_cart_store_fk" FOREIGN KEY ("cart_id","store_id") REFERENCES "public"."checkout_carts"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_cart_items" ADD CONSTRAINT "checkout_cart_items_sku_store_fk" FOREIGN KEY ("sku_id","store_id") REFERENCES "public"."product_skus"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_carts" ADD CONSTRAINT "checkout_carts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_carts" ADD CONSTRAINT "checkout_carts_zone_store_fk" FOREIGN KEY ("zone_id","store_id") REFERENCES "public"."store_shipping_zones"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD CONSTRAINT "checkout_quotes_cart_store_fk" FOREIGN KEY ("cart_id","store_id") REFERENCES "public"."checkout_carts"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD CONSTRAINT "checkout_quotes_zone_store_fk" FOREIGN KEY ("zone_id","store_id") REFERENCES "public"."store_shipping_zones"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_sku_store_fk" FOREIGN KEY ("sku_id","store_id") REFERENCES "public"."product_skus"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_intents" ADD CONSTRAINT "notification_intents_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_store_fk" FOREIGN KEY ("order_id","store_id") REFERENCES "public"."orders"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_sku_store_fk" FOREIGN KEY ("sku_id","store_id") REFERENCES "public"."product_skus"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_product_store_fk" FOREIGN KEY ("product_id","store_id") REFERENCES "public"."products"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_number_counters" ADD CONSTRAINT "order_number_counters_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_quote_store_fk" FOREIGN KEY ("quote_id","store_id") REFERENCES "public"."checkout_quotes"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_zone_store_fk" FOREIGN KEY ("zone_id","store_id") REFERENCES "public"."store_shipping_zones"("id","store_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "checkout_carts_open_buyer_unique" ON "checkout_carts" USING btree ("store_id","buyer_id") WHERE "checkout_carts"."status" = 'open';--> statement-breakpoint
CREATE INDEX "checkout_carts_store_buyer_idx" ON "checkout_carts" USING btree ("store_id","buyer_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "checkout_quotes_store_key_unique" ON "checkout_quotes" USING btree ("store_id","checkout_key");--> statement-breakpoint
CREATE INDEX "checkout_quotes_cart_status_idx" ON "checkout_quotes" USING btree ("cart_id","status");--> statement-breakpoint
CREATE INDEX "inventory_reservations_store_sku_status_idx" ON "inventory_reservations" USING btree ("store_id","sku_id","status");--> statement-breakpoint
CREATE INDEX "notification_intents_status_created_idx" ON "notification_intents" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_store_number_unique" ON "orders" USING btree ("store_id","order_number");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_buyer_checkout_key_unique" ON "orders" USING btree ("store_id","buyer_id","checkout_key");--> statement-breakpoint
CREATE INDEX "orders_buyer_created_idx" ON "orders" USING btree ("store_id","buyer_id","created_at","id");