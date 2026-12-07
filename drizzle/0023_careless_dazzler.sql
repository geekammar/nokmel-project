CREATE TYPE "public"."checkout_fulfillment_method" AS ENUM('delivery', 'pickup');--> statement-breakpoint
CREATE TYPE "public"."checkout_requirement" AS ENUM('required', 'optional', 'hidden');--> statement-breakpoint
ALTER TYPE "public"."checkout_fulfillment_status" ADD VALUE 'ready_for_pickup' BEFORE 'shipped';--> statement-breakpoint
ALTER TYPE "public"."order_command" ADD VALUE 'ready_for_pickup' BEFORE 'ship';--> statement-breakpoint
ALTER TABLE "checkout_quotes" ALTER COLUMN "customer_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ALTER COLUMN "customer_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ALTER COLUMN "address_text" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ALTER COLUMN "zone_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ALTER COLUMN "zone_name_ar" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ALTER COLUMN "zone_name_en" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "customer_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "customer_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "address_text" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "zone_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "zone_name_ar" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "zone_name_en" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_carts" ADD COLUMN "customer_name_skipped" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_carts" ADD COLUMN "customer_phone_skipped" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "fulfillment_method" "checkout_fulfillment_method" DEFAULT 'delivery' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "pickup_instructions_ar" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "pickup_instructions_en" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "customer_name_requirement" "checkout_requirement" DEFAULT 'required' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "customer_phone_requirement" "checkout_requirement" DEFAULT 'required' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "quantity_limit" integer DEFAULT 99 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "fulfillment_method" "checkout_fulfillment_method" DEFAULT 'delivery' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_instructions_ar" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_instructions_en" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ready_for_pickup_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "fulfillment_method" "checkout_fulfillment_method" DEFAULT 'delivery' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "pickup_instructions_ar" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "pickup_instructions_en" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "pickup_customer_name_requirement" "checkout_requirement" DEFAULT 'required' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "pickup_customer_phone_requirement" "checkout_requirement" DEFAULT 'required' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "quantity_selection_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD CONSTRAINT "checkout_quotes_quantity_limit_range" CHECK ("checkout_quotes"."quantity_limit" > 0 and "checkout_quotes"."quantity_limit" <= 99);