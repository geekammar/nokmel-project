ALTER TABLE "stores" ADD COLUMN "storefront_label_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_storefront_label_overrides_shape" CHECK (
      jsonb_typeof("stores"."storefront_label_overrides") = 'object'
      and coalesce(jsonb_typeof("stores"."storefront_label_overrides"->'ar'), 'object') = 'object'
      and coalesce(jsonb_typeof("stores"."storefront_label_overrides"->'en'), 'object') = 'object'
    );--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_storefront_label_overrides_locales" CHECK (
      "stores"."storefront_label_overrides" - 'ar' - 'en' = '{}'::jsonb
    );