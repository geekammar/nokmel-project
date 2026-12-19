ALTER TABLE "order_lines" ALTER COLUMN "name_ar" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ALTER COLUMN "name_en" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "name_locale" "store_locale";--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_product_name_snapshot" CHECK ((
      "order_lines"."name" is not null and "order_lines"."name_locale" is not null
      and "order_lines"."name_ar" is null and "order_lines"."name_en" is null
    ) or (
      "order_lines"."name" is null and "order_lines"."name_locale" is null
      and "order_lines"."name_ar" is not null and "order_lines"."name_en" is not null
    ));