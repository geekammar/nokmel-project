ALTER TABLE "checkout_carts" ADD COLUMN "other_area_selected" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD COLUMN "other_area_selected" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "other_area_selected" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "other_area_shipping_fee_minor" integer;--> statement-breakpoint
ALTER TABLE "checkout_carts" ADD CONSTRAINT "checkout_carts_other_area_zone" CHECK (not ("checkout_carts"."other_area_selected" and "checkout_carts"."zone_id" is not null));--> statement-breakpoint
ALTER TABLE "checkout_quotes" ADD CONSTRAINT "checkout_quotes_other_area_zone" CHECK (not ("checkout_quotes"."other_area_selected" and "checkout_quotes"."zone_id" is not null));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_other_area_zone" CHECK (not ("orders"."other_area_selected" and "orders"."zone_id" is not null));--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_other_area_fee_nonnegative" CHECK (
      "stores"."other_area_shipping_fee_minor" is null or "stores"."other_area_shipping_fee_minor" >= 0
    );
--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_context_valid";--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_context_valid" CHECK (
    (("conversations"."context_kind" in ('store', 'cart', 'shipping') and "conversations"."context_id" is null) or
      ("conversations"."context_kind" in ('product', 'order') and "conversations"."context_id" is not null))
    and ("conversations"."context"->>'kind' = "conversations"."context_kind") is true
  );
