ALTER TABLE "products" ADD COLUMN "name" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "description" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "name_locale" "store_locale";
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "description_locale" "store_locale";
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_original_name_valid" CHECK ((
      ("products"."name" is null and "products"."name_locale" is null) or
      ("products"."name" is not null and "products"."name_locale" is not null and
       length(trim("products"."name")) > 0 and length("products"."name") <= 80)
    ));
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_original_description_valid" CHECK ((
      ("products"."description" is null and "products"."description_locale" is null) or
      ("products"."description" is not null and "products"."description_locale" is not null and
       length(trim("products"."description")) > 0 and length("products"."description") <= 1000)
    ));
