ALTER TABLE "products" ALTER COLUMN "name_ar" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "name_en" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_has_readable_name" CHECK ("products"."name" is not null or ("products"."name_ar" is not null and "products"."name_en" is not null));